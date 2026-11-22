import { and, eq, inArray, isNotNull, max, notExists, sql } from "drizzle-orm";
import type { Database } from "./db.server";
import { cardCheckins, cards, travelProfileSuggestions } from "./db/schema";

const NUDGE_DAYS = 30;

export type PostTripNudge = { tripId: string; path: string; title: string; kind: "review"; unanswered: number }
  | { tripId: string; path: string; title: string; kind: "learn" };

/**
 * For the most recent trip that ended within the last month: ask for a review
 * while stops are unmarked, then offer to update the travel style once.
 * `trips` must already be limited to trips the user owns.
 */
export async function loadPostTripNudge(db: Database, userId: string, trips: { id: string; code: string | null; title: string; end: string | null }[], today: string): Promise<PostTripNudge | null> {
  const cutoff = new Date(`${today}T12:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - NUDGE_DAYS);
  const since = cutoff.toISOString().slice(0, 10);
  const trip = trips.filter((trip) => trip.end && trip.end < today && trip.end >= since)
    .sort((a, b) => b.end!.localeCompare(a.end!))[0];
  if (!trip) return null;
  const base = { tripId: trip.id, title: trip.title, path: `/trips/${trip.code ?? trip.id}/live/review` };
  const [stops, suggested] = await Promise.all([
    db.select({ total: sql<number>`count(*)`, unanswered: sql<number>`sum(CASE WHEN ${notExists(db.select({ one: sql`1` }).from(cardCheckins)
      .where(and(eq(cardCheckins.cardId, cards.id), eq(cardCheckins.userId, userId))))} THEN 1 ELSE 0 END)` })
      .from(cards).where(and(eq(cards.tripId, trip.id), isNotNull(cards.tripDayId), inArray(cards.type, ["location", "hike", "event"]))).get(),
    db.select({ last: max(travelProfileSuggestions.createdAt) }).from(travelProfileSuggestions).where(eq(travelProfileSuggestions.userId, userId)).get(),
  ]);
  if (!stops?.total) return null;
  if (stops.unanswered > 0) return { ...base, kind: "review", unanswered: Number(stops.unanswered) };
  // Suggestions made after the trip ended already include it.
  if (suggested?.last && suggested.last.slice(0, 10) > trip.end!) return null;
  return { ...base, kind: "learn", path: "/profile" };
}
