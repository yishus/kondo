import { env } from "cloudflare:workers";
import { and, eq, gte, inArray, isNotNull } from "drizzle-orm";

import type { Database } from "./db.server";
import { cards, flightStatuses, tripDays, trips } from "./db/schema";
import { effectiveTimezone, zonedDateTime } from "./timezones";
import { flightNotices, nextFlightCheck, trackedFlightIdent, type FlightSnapshot } from "./flight-status";
import { pushToTripOwners } from "./push-subscriptions.server";

const AEROAPI_URL = "https://aeroapi.flightaware.com/aeroapi";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// AeroAPI's /flights/{ident} accepts start/end at most 2 days ahead.
const LOOKAHEAD = 2 * DAY;
// The Personal tier allows about 10 result sets a minute; stay under it per run.
const MAX_LOOKUPS_PER_RUN = 8;
// The inbound aircraft is usually only known in the last few hours.
const INBOUND_WINDOW = 3 * HOUR;

class RateLimitedError extends Error {}

function aeroApiKey() {
  return (env as typeof env & { AEROAPI_KEY?: string }).AEROAPI_KEY?.trim() || null;
}

type AeroAirport = { code?: string | null; code_iata?: string | null; timezone?: string | null } | null;
type AeroFlight = {
  ident: string; ident_iata?: string | null; fa_flight_id: string; status?: string | null;
  cancelled?: boolean; diverted?: boolean; origin?: AeroAirport; destination?: AeroAirport;
  terminal_origin?: string | null; gate_origin?: string | null;
  terminal_destination?: string | null; gate_destination?: string | null; baggage_claim?: string | null;
  scheduled_out?: string | null; estimated_out?: string | null; actual_out?: string | null;
  scheduled_off?: string | null;
  scheduled_in?: string | null; estimated_in?: string | null; actual_in?: string | null;
  departure_delay?: number | null; arrival_delay?: number | null;
};

async function aeroGet(path: string, params: Record<string, string>, apiKey: string) {
  const response = await fetch(`${AEROAPI_URL}${path}?${new URLSearchParams(params)}`, {
    headers: { "x-apikey": apiKey, accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
  });
  if (response.status === 429) throw new RateLimitedError("AeroAPI rate limit reached");
  if (!response.ok) throw new Error(`AeroAPI ${path} returned ${response.status}`);
  const body = await response.json() as { flights?: AeroFlight[] };
  return body.flights ?? [];
}

function airport(value: AeroAirport) {
  return { code: value?.code_iata || value?.code || "?", timezone: value?.timezone ?? null };
}

function snapshot(flight: AeroFlight): FlightSnapshot {
  return {
    ident: flight.ident_iata || flight.ident,
    status: flight.status ?? "",
    cancelled: Boolean(flight.cancelled),
    diverted: Boolean(flight.diverted),
    origin: airport(flight.origin ?? null),
    destination: airport(flight.destination ?? null),
    terminalOrigin: flight.terminal_origin ?? null,
    gateOrigin: flight.gate_origin ?? null,
    terminalDestination: flight.terminal_destination ?? null,
    gateDestination: flight.gate_destination ?? null,
    baggageClaim: flight.baggage_claim ?? null,
    scheduledOut: flight.scheduled_out ?? flight.scheduled_off ?? null,
    estimatedOut: flight.estimated_out ?? null,
    actualOut: flight.actual_out ?? null,
    scheduledIn: flight.scheduled_in ?? null,
    estimatedIn: flight.estimated_in ?? null,
    actualIn: flight.actual_in ?? null,
    departureDelay: flight.departure_delay ?? null,
    arrivalDelay: flight.arrival_delay ?? null,
  };
}

function localParts(iso: string, timezone: string) {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date(iso)).map(({ type, value }) => [type, value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
  } catch {
    return null;
  }
}

type FlightCard = {
  cardId: string;
  tripId: string;
  tripCode: string | null;
  ident: string;
  flightDate: string;
  departureTime: string;
  /** Best guess at departure, from the card's date, time and time zone. */
  approxDeparture: number;
};

/** Pick the flight on the card's local date, closest to its departure time when one is set. */
function chooseFlight(flights: AeroFlight[], card: FlightCard) {
  const wantedMinutes = /^\d{2}:\d{2}$/.test(card.departureTime)
    ? Number(card.departureTime.slice(0, 2)) * 60 + Number(card.departureTime.slice(3)) : null;
  const candidates = flights.flatMap((flight) => {
    const out = flight.scheduled_out ?? flight.scheduled_off;
    if (!out) return [];
    const local = localParts(out, flight.origin?.timezone ?? "UTC");
    if (local?.date === card.flightDate) {
      return [{ flight, score: wantedMinutes === null ? 0 : Math.abs(local.minutes - wantedMinutes) }];
    }
    // Fall back to the card's own clock when the airport zone disagrees with the trip day.
    const distance = Math.abs(Date.parse(out) - card.approxDeparture);
    return distance <= 12 * HOUR ? [{ flight, score: 10_000 + distance / MINUTE }] : [];
  });
  return candidates.sort((a, b) => a.score - b.score)[0]?.flight ?? null;
}

/** The first moment AeroAPI can return the flight, or null once it is long past. */
function firstCheck(card: FlightCard, now: number) {
  if (now > card.approxDeparture + 6 * HOUR) return null;
  return Math.max(now, card.approxDeparture - LOOKAHEAD + 30 * MINUTE);
}

// IATA airline codes can be shared (JL is Japan Airlines and Jet Linx), and
// AeroAPI then returns nothing for an IATA flight number. Resolve the ICAO code
// once per airline per isolate.
const icaoByIata = new Map<string, string | null>();
async function icaoAirline(iata: string, apiKey: string) {
  if (icaoByIata.has(iata)) return icaoByIata.get(iata) ?? null;
  const response = await fetch(`${AEROAPI_URL}/operators/${encodeURIComponent(iata)}`, {
    headers: { "x-apikey": apiKey, accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
  });
  if (response.status === 429) throw new RateLimitedError("AeroAPI rate limit reached");
  const icao = response.ok ? ((await response.json()) as { icao?: string | null }).icao ?? null : null;
  if (response.ok || response.status === 404) icaoByIata.set(iata, icao);
  return icao;
}

/** Flight numbers to search for, most reliable first: ICAO (JAL505), then as typed (JL505). */
async function searchIdents(ident: string, apiKey: string) {
  const match = /^([A-Z0-9]{2})(\d.*)$/.exec(ident);
  if (!match || /^[A-Z]{3}\d/.test(ident)) return [ident];
  const icao = await icaoAirline(match[1], apiKey);
  return icao ? [`${icao}${match[2]}`, ident] : [ident];
}

async function lookUp(card: FlightCard, faFlightId: string | null, apiKey: string, now: number) {
  if (faFlightId) {
    const [flight] = await aeroGet(`/flights/${encodeURIComponent(faFlightId)}`, { ident_type: "fa_flight_id" }, apiKey);
    if (flight) return flight;
  }
  // Search a window around the card's day, within what AeroAPI allows.
  const start = Math.max(card.approxDeparture - 18 * HOUR, now - 9 * DAY);
  const end = Math.min(card.approxDeparture + 18 * HOUR, now + LOOKAHEAD - MINUTE);
  if (end <= start) return null;
  for (const ident of await searchIdents(card.ident, apiKey)) {
    const flights = await aeroGet(`/flights/${encodeURIComponent(ident)}`, {
      ident_type: "designator",
      start: new Date(start).toISOString().replace(/\.\d{3}Z$/, "Z"),
      end: new Date(end).toISOString().replace(/\.\d{3}Z$/, "Z"),
    }, apiKey);
    const flight = chooseFlight(flights, card);
    if (flight) return flight;
  }
  return null;
}

/**
 * The aircraft's previous flight, in the final hours before departure (when
 * AeroAPI knows it). Reuses the last lookup once that flight has landed.
 */
async function lookUpInbound(flight: AeroFlight, saved: FlightSnapshot, previous: FlightSnapshot | null, apiKey: string, now: number) {
  const inboundId = (flight as AeroFlight & { inbound_fa_flight_id?: string | null }).inbound_fa_flight_id;
  const departure = Date.parse(saved.estimatedOut ?? saved.scheduledOut ?? "");
  if (!inboundId || saved.actualOut || saved.cancelled || !Number.isFinite(departure) || departure - now > INBOUND_WINDOW) return null;
  if (previous?.inbound?.faFlightId === inboundId && previous.inbound.actualIn) return previous.inbound;
  const [inbound] = await aeroGet(`/flights/${encodeURIComponent(inboundId)}`, { ident_type: "fa_flight_id" }, apiKey);
  if (!inbound) return null;
  return {
    faFlightId: inbound.fa_flight_id, ident: inbound.ident_iata || inbound.ident,
    origin: airport(inbound.origin ?? null).code, cancelled: Boolean(inbound.cancelled),
    actualOut: inbound.actual_out ?? null, estimatedIn: inbound.estimated_in ?? inbound.scheduled_in ?? null, actualIn: inbound.actual_in ?? null,
  };
}

async function refresh(db: Database, card: FlightCard, faFlightId: string | null, previous: FlightSnapshot | null, apiKey: string, now: number) {
  const flight = await lookUp(card, faFlightId, apiKey, now);
  const checkedAt = new Date(now).toISOString();
  if (!flight) {
    // Schedules can appear late; keep trying a few times a day until the flight would have left.
    const next = now > card.approxDeparture + 6 * HOUR ? null : now + 3 * HOUR;
    await db.update(flightStatuses).set({ state: "not_found", faFlightId: null, checkedAt, nextCheckAt: next })
      .where(eq(flightStatuses.cardId, card.cardId));
    return;
  }
  const saved = snapshot(flight);
  // A rematch (different flight) starts fresh rather than reporting changes.
  const sameFlight = previous && faFlightId === flight.fa_flight_id ? previous : null;
  try {
    saved.inbound = await lookUpInbound(flight, saved, sameFlight, apiKey, now);
  } catch (error) {
    if (error instanceof RateLimitedError) throw error;
    console.error("Could not look up inbound flight", card.cardId, error);
    saved.inbound = sameFlight?.inbound ?? null;
  }
  await db.update(flightStatuses).set({
    state: "matched", faFlightId: flight.fa_flight_id, flight: saved, checkedAt, nextCheckAt: nextFlightCheck(saved, now),
  }).where(eq(flightStatuses.cardId, card.cardId));

  const notices = flightNotices(sameFlight, saved);
  if (notices.length) {
    await pushToTripOwners(db, card.tripId, {
      title: notices[0].title,
      body: notices.map((notice, index) => (index === 0 ? notice.body : `${notice.title}. ${notice.body}`)).join("\n"),
      url: `/trips/${encodeURIComponent(card.tripCode ?? card.tripId)}`,
      // Newer news about the same flight replaces the older notification.
      tag: `flight-${card.cardId}`,
    });
  }
}

/** Flight cards on days from yesterday on, with their saved status rows. */
async function loadFlightCards(db: Database, now: number, cardId?: string) {
  const rows = await db.select({
    cardId: cards.id, tripId: cards.tripId, tripCode: trips.code, type: cards.type, transportMode: cards.transportMode, serviceNumber: cards.serviceNumber,
    departureTime: cards.departureTime, departureTimezone: cards.departureTimezone,
    tripDate: tripDays.tripDate, dayTimezone: tripDays.timezone, tripTimezone: trips.timezone,
    status: {
      ident: flightStatuses.ident, flightDate: flightStatuses.flightDate, departureTime: flightStatuses.departureTime,
      faFlightId: flightStatuses.faFlightId, nextCheckAt: flightStatuses.nextCheckAt, flight: flightStatuses.flight,
    },
  }).from(cards)
    .innerJoin(tripDays, eq(tripDays.id, cards.tripDayId))
    .innerJoin(trips, eq(trips.id, cards.tripId))
    .leftJoin(flightStatuses, eq(flightStatuses.cardId, cards.id))
    .where(and(
      eq(cards.type, "transport"), eq(cards.transportMode, "flight"),
      gte(tripDays.tripDate, new Date(now - DAY).toISOString().slice(0, 10)),
      cardId ? eq(cards.id, cardId) : undefined,
    ));

  return rows.flatMap((row) => {
    const ident = trackedFlightIdent(row);
    if (!ident) return [];
    const timezone = row.departureTimezone || effectiveTimezone(row.tripTimezone, row.dayTimezone) || "UTC";
    const time = /^\d{2}:\d{2}$/.test(row.departureTime) ? row.departureTime : "12:00";
    const approx = zonedDateTime(row.tripDate, time, timezone)?.getTime() ?? Date.parse(`${row.tripDate}T${time}:00Z`);
    const card: FlightCard = { cardId: row.cardId, tripId: row.tripId, tripCode: row.tripCode, ident, flightDate: row.tripDate, departureTime: row.departureTime, approxDeparture: approx };
    // The left join yields a status object of nulls when there is no row.
    const status = row.status?.ident ? row.status : null;
    return [{ card, status }];
  });
}

type LoadedFlightCard = Awaited<ReturnType<typeof loadFlightCards>>[number];

/** Start (or restart) tracking when a card's flight number, date or time changed. */
async function syncCard(db: Database, { card, status }: LoadedFlightCard, now: number) {
  if (status && status.ident === card.ident && status.flightDate === card.flightDate && status.departureTime === card.departureTime) {
    return status;
  }
  const fresh = {
    ident: card.ident, flightDate: card.flightDate, departureTime: card.departureTime,
    state: "pending" as const, faFlightId: null, flight: null, checkedAt: null, nextCheckAt: firstCheck(card, now),
  };
  await db.insert(flightStatuses).values({ cardId: card.cardId, ...fresh })
    .onConflictDoUpdate({ target: flightStatuses.cardId, set: fresh });
  return fresh;
}

/** Scheduled job: start tracking new flight cards and refresh the ones that are due. */
export async function runFlightStatusJob(db: Database, now = Date.now()) {
  const apiKey = aeroApiKey();
  if (!apiKey) return;

  const loaded = await loadFlightCards(db, now);

  // Rows for cards that are no longer trackable flights stop being refreshed.
  const tracked = new Set(loaded.map(({ card }) => card.cardId));
  const scheduled = await db.select({ cardId: flightStatuses.cardId }).from(flightStatuses)
    .where(isNotNull(flightStatuses.nextCheckAt));
  const stale = scheduled.map(({ cardId }) => cardId).filter((cardId) => !tracked.has(cardId));
  // Chunked to stay under D1's bound-parameter limit.
  for (let index = 0; index < stale.length; index += 50) {
    await db.update(flightStatuses).set({ nextCheckAt: null })
      .where(inArray(flightStatuses.cardId, stale.slice(index, index + 50)));
  }

  const due: { card: FlightCard; faFlightId: string | null; previous: FlightSnapshot | null; nextCheckAt: number }[] = [];
  for (const entry of loaded) {
    const status = await syncCard(db, entry, now);
    if (status.nextCheckAt !== null && status.nextCheckAt <= now) {
      due.push({ card: entry.card, faFlightId: status.faFlightId, previous: status.flight ?? null, nextCheckAt: status.nextCheckAt });
    }
  }

  due.sort((a, b) => a.nextCheckAt - b.nextCheckAt);
  // Each refresh can take two lookups (the flight and its inbound aircraft).
  for (const { card, faFlightId, previous } of due.slice(0, MAX_LOOKUPS_PER_RUN / 2)) {
    try {
      await refresh(db, card, faFlightId, previous, apiKey, now);
    } catch (error) {
      if (error instanceof RateLimitedError) break;
      console.error("Could not refresh flight status", card.cardId, error);
      await db.update(flightStatuses).set({ nextCheckAt: now + 15 * MINUTE }).where(eq(flightStatuses.cardId, card.cardId));
    }
  }
}

/**
 * After a card is saved or moved: start tracking and, when the flight is
 * already within AeroAPI's window, look it up now so the card shows it at once.
 * Never throws; the scheduled job retries anything that fails here.
 */
export async function refreshFlightCard(db: Database, cardId: string, now = Date.now()) {
  try {
    const apiKey = aeroApiKey();
    if (!apiKey) return;
    const [entry] = await loadFlightCards(db, now, cardId);
    if (!entry) return;
    const status = await syncCard(db, entry, now);
    if (status.nextCheckAt !== null && status.nextCheckAt <= now) {
      await refresh(db, entry.card, status.faFlightId, status.flight ?? null, apiKey, now);
    }
  } catch (error) {
    console.error("Could not look up flight status", cardId, error);
  }
}
