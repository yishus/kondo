// Shared (client-safe) flight status types and display helpers. Lookups and
// scheduling live in flight-status.server.ts.

/** The subset of an AeroAPI flight record that Kondo stores and shows. */
export type FlightSnapshot = {
  ident: string;
  status: string;
  cancelled: boolean;
  diverted: boolean;
  origin: { code: string; timezone: string | null };
  destination: { code: string; timezone: string | null };
  terminalOrigin: string | null;
  gateOrigin: string | null;
  terminalDestination: string | null;
  gateDestination: string | null;
  baggageClaim: string | null;
  scheduledOut: string | null;
  estimatedOut: string | null;
  actualOut: string | null;
  scheduledIn: string | null;
  estimatedIn: string | null;
  actualIn: string | null;
  /** Seconds; positive is late. */
  departureDelay: number | null;
  arrivalDelay: number | null;
  /** The aircraft's previous flight, looked up in the final hours before departure. */
  inbound?: InboundFlight | null;
};

export type InboundFlight = {
  faFlightId: string;
  ident: string;
  /** Where the plane is coming from. */
  origin: string;
  cancelled: boolean;
  actualOut: string | null;
  estimatedIn: string | null;
  actualIn: string | null;
};

export type FlightStatusView = {
  state: "pending" | "matched" | "not_found";
  ident: string;
  flight: FlightSnapshot | null;
  checkedAt: string | null;
};

/**
 * Normalize a typed flight number ("nh 053", "JAL-5", "ANA53") to an airline
 * designator plus number without leading zeros ("NH53", "JAL5"). Returns null
 * when it does not look like a flight number.
 */
export function normalizeFlightIdent(raw: string) {
  const compact = raw.toUpperCase().replace(/[\s-]/g, "");
  const match = /^([A-Z]{3}|[A-Z0-9]{2})0*(\d{1,4}[A-Z]?)$/.exec(compact);
  if (!match || !/[A-Z]/.test(match[1])) return null;
  return `${match[1]}${match[2]}`;
}

type FlightCardFields = { type: string; transportMode: string | null; serviceNumber: string; departureTime: string };

/** The ident to track for a card, or null when it is not a trackable flight. */
export function trackedFlightIdent(card: FlightCardFields) {
  if (card.type !== "transport" || card.transportMode !== "flight") return null;
  return normalizeFlightIdent(card.serviceNumber);
}

/** A saved status belongs to a card only while its flight number, date and time are unchanged. */
export function flightStatusMatchesCard(
  status: { ident: string; flightDate: string; departureTime: string },
  card: FlightCardFields,
  tripDate: string | null,
) {
  return tripDate !== null && status.ident === trackedFlightIdent(card)
    && status.flightDate === tripDate && status.departureTime === card.departureTime;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** When to look again, from what is known about the flight now. Null means finished. */
export function nextFlightCheck(flight: FlightSnapshot, now: number) {
  if (flight.cancelled || flight.actualIn) return null;
  const at = (iso: string | null) => (iso ? Date.parse(iso) : Number.NaN);
  if (flight.actualOut) {
    const arrival = at(flight.estimatedIn ?? flight.scheduledIn);
    if (!Number.isFinite(arrival) || now > arrival + 6 * HOUR) return null;
    // One look shortly after landing picks up the arrival gate and baggage belt.
    return Math.max(now + 20 * MINUTE, arrival + 10 * MINUTE);
  }
  const departure = at(flight.estimatedOut ?? flight.scheduledOut);
  if (!Number.isFinite(departure)) return null;
  const untilDeparture = departure - now;
  if (untilDeparture > 26 * HOUR) return departure - 24 * HOUR;
  if (untilDeparture > 4 * HOUR) return departure - 3 * HOUR;
  if (untilDeparture > 2 * HOUR) return departure - 2 * HOUR;
  // Gates and delays settle in the last two hours.
  if (untilDeparture > -6 * HOUR) return now + 10 * MINUTE;
  return null;
}

// AeroAPI uses placeholder gate values such as "UNPL" (unplanned).
const placeholderGates = new Set(["UNPL", "TBD", "TBA", "-"]);
export function displayGate(gate: string | null) {
  const value = gate?.trim();
  return value && !placeholderGates.has(value.toUpperCase()) ? value : null;
}

export function formatAirportTime(iso: string | null, timezone: string | null) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: timezone ?? "UTC" }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(date);
  }
}

function minutesBetween(later: string | null, earlier: string | null) {
  if (!later || !earlier) return null;
  const difference = Date.parse(later) - Date.parse(earlier);
  return Number.isFinite(difference) ? Math.round(difference / 60_000) : null;
}

export type FlightPhase = "cancelled" | "diverted" | "landed" | "departed" | "delayed" | "on_time";

export function flightPhase(flight: FlightSnapshot): { phase: FlightPhase; label: string; delayMinutes: number } {
  const delayMinutes = Math.max(0,
    minutesBetween(flight.estimatedOut, flight.scheduledOut)
    ?? (flight.departureDelay === null ? 0 : Math.round(flight.departureDelay / 60)));
  if (flight.cancelled) return { phase: "cancelled", label: "Cancelled", delayMinutes };
  if (flight.diverted) return { phase: "diverted", label: "Diverted", delayMinutes };
  if (flight.actualIn) return { phase: "landed", label: "Landed", delayMinutes };
  if (flight.actualOut) return { phase: "departed", label: "Departed", delayMinutes };
  // Small schedule drift is not worth flagging.
  if (delayMinutes >= 5) return { phase: "delayed", label: `Delayed ${formatDelay(delayMinutes)}`, delayMinutes };
  return { phase: "on_time", label: "On time", delayMinutes };
}

export function formatDelay(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

// Time to deplane, clean and board a domestic narrow-body; a conservative rule
// of thumb, not a per-airline figure.
export const TURNAROUND_MINUTES = 35;

/**
 * When the plane for this flight is still on (or just finishing) a late
 * previous flight, the departure it allows. Null when there is nothing to warn
 * about: no inbound data, departed, cancelled, or the plane will be ready in time
 * for the airline's current estimate.
 */
export function inboundWarning(flight: FlightSnapshot) {
  const inbound = flight.inbound;
  if (!inbound || inbound.cancelled || flight.cancelled || flight.actualOut) return null;
  const departure = Date.parse(flight.estimatedOut ?? flight.scheduledOut ?? "");
  const scheduled = Date.parse(flight.scheduledOut ?? "");
  const arrives = Date.parse(inbound.actualIn ?? inbound.estimatedIn ?? "");
  if (!Number.isFinite(departure) || !Number.isFinite(scheduled) || !Number.isFinite(arrives)) return null;
  const readyAt = arrives + TURNAROUND_MINUTES * MINUTE;
  // Only warn when this goes beyond what the airline already shows.
  if (readyAt - departure < 10 * MINUTE) return null;
  return {
    readyAt: new Date(readyAt).toISOString(),
    likelyDelayMinutes: Math.round((readyAt - scheduled) / MINUTE),
    /** "landed", "en_route" (left its origin) or "not_departed". */
    stage: inbound.actualIn ? "landed" as const : inbound.actualOut ? "en_route" as const : "not_departed" as const,
    inbound,
  };
}

export function inboundWarningText(flight: FlightSnapshot) {
  const warning = inboundWarning(flight);
  if (!warning) return null;
  // The inbound flight lands at this flight's origin, so use that clock.
  const lands = formatAirportTime(warning.inbound.actualIn ?? warning.inbound.estimatedIn, flight.origin.timezone);
  const where = warning.stage === "landed" ? `Your plane only landed at ${lands}`
    : warning.stage === "en_route" ? `Your plane is still flying in from ${warning.inbound.origin}, landing ${lands}`
    : `Your plane hasn’t left ${warning.inbound.origin} yet; due to land ${lands}`;
  return `${where}. Likely about ${formatDelay(warning.likelyDelayMinutes)} late.`;
}

export type FlightNotice = { title: string; body: string };

/**
 * What changed between two lookups that is worth a push notification. Empty
 * for the first lookup, so matching a flight never notifies.
 */
export function flightNotices(previous: FlightSnapshot | null, next: FlightSnapshot): FlightNotice[] {
  if (!previous) return [];
  const notices: FlightNotice[] = [];
  const departs = (flight: FlightSnapshot) => Date.parse(flight.estimatedOut ?? flight.scheduledOut ?? "");
  const where = [next.origin.code, next.terminalOrigin && (/^\d+$/.test(next.terminalOrigin) ? `T${next.terminalOrigin}` : `Terminal ${next.terminalOrigin}`)].filter(Boolean).join(" ");
  const departure = formatAirportTime(next.estimatedOut ?? next.scheduledOut, next.origin.timezone);

  if (next.cancelled && !previous.cancelled) {
    return [{ title: `${next.ident} is cancelled`, body: `${next.origin.code} → ${next.destination.code}. Check with the airline for rebooking.` }];
  }
  if (next.diverted && !previous.diverted) {
    notices.push({ title: `${next.ident} is diverted`, body: `It won’t arrive at ${next.destination.code} as planned.` });
  }

  if (!next.actualOut) {
    const before = displayGate(previous.gateOrigin);
    const after = displayGate(next.gateOrigin);
    if (after && before && after !== before) {
      notices.push({ title: `Gate change: ${next.ident} now at ${after}`, body: `Was ${before}. ${where} · departs ${departure}` });
    } else if (after && !before) {
      notices.push({ title: `${next.ident} departs from gate ${after}`, body: `${where} · departs ${departure}` });
    }

    const later = (departs(next) - departs(previous)) / MINUTE;
    if (Number.isFinite(later) && later >= 15) {
      const { delayMinutes } = flightPhase(next);
      notices.push({ title: `${next.ident} delayed ${formatDelay(delayMinutes)}`, body: `Now departs ${departure} from ${where}.` });
    }

    const warning = inboundWarning(next);
    const earlier = inboundWarning(previous);
    if (warning && warning.likelyDelayMinutes >= 15
      && (!earlier || warning.likelyDelayMinutes - earlier.likelyDelayMinutes >= 15)) {
      notices.push({ title: `${next.ident} will likely leave late`, body: inboundWarningText(next) ?? "" });
    }
  }

  if (next.actualIn && !previous.actualIn) {
    const arrivalGate = displayGate(next.gateDestination);
    notices.push({
      title: `${next.ident} landed at ${next.destination.code}`,
      body: [arrivalGate && `Gate ${arrivalGate}`, next.baggageClaim && `Bags at belt ${next.baggageClaim}`].filter(Boolean).join(" · ") || "Welcome!",
    });
  } else if (next.actualIn && next.baggageClaim && !previous.baggageClaim) {
    notices.push({ title: `${next.ident} bags at belt ${next.baggageClaim}`, body: `${next.destination.code}` });
  }
  return notices;
}
