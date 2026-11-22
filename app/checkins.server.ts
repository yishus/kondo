import { and, asc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import type { Database } from "./db.server";
import { cardCheckins, cards, tripDays, tripOwners, user } from "./db/schema";
import { nextCardRank } from "./card-rank.server";
import { readCheckinForm, type CheckinMap, type CompanionCheckins } from "./checkins";

const checkableCard = (tripId: string) => and(eq(cards.tripId, tripId), isNotNull(cards.tripDayId), inArray(cards.type, ["location", "hike", "event"]));

/** The current traveler's own check-ins for one trip. Called after ownership authorization. */
export async function loadCheckins(db: Database, tripId: string, userId: string): Promise<CheckinMap> {
  const rows = await db.select({ cardId: cardCheckins.cardId, status: cardCheckins.status, skipReason: cardCheckins.skipReason, reaction: cardCheckins.reaction, note: cardCheckins.note })
    .from(cardCheckins).innerJoin(cards, eq(cards.id, cardCheckins.cardId))
    .where(and(eq(cardCheckins.userId, userId), eq(cards.tripId, tripId)));
  return Object.fromEntries(rows.map(({ cardId, ...checkin }) => [cardId, checkin]));
}

/** Current co-owners' check-ins for one trip, by card. Called after ownership authorization. */
export async function loadCompanionCheckins(db: Database, tripId: string, userId: string): Promise<CompanionCheckins> {
  const rows = await db.select({ cardId: cardCheckins.cardId, name: user.name, status: cardCheckins.status })
    .from(cardCheckins)
    .innerJoin(cards, eq(cards.id, cardCheckins.cardId))
    .innerJoin(tripOwners, and(eq(tripOwners.tripId, cards.tripId), eq(tripOwners.userId, cardCheckins.userId)))
    .innerJoin(user, eq(user.id, cardCheckins.userId))
    .where(and(eq(cards.tripId, tripId), ne(cardCheckins.userId, userId)))
    .orderBy(asc(user.name));
  const byCard: CompanionCheckins = {};
  for (const { cardId, ...checkin } of rows) (byCard[cardId] ??= []).push(checkin);
  return byCard;
}

/** Called after ownership authorization of tripId. */
export async function saveCheckin(db: Database, tripId: string, userId: string, form: FormData) {
  const result = readCheckinForm(form);
  if (!result.ok) return result;
  const { value } = result;
  const updatedAt = new Date().toISOString();
  if (value.intent === "set" || value.intent === "clear") {
    const card = await db.select({ id: cards.id }).from(cards).where(and(eq(cards.id, value.cardId), checkableCard(tripId))).get();
    if (!card) return { ok: false as const, error: "This stop is no longer on the itinerary." };
    if (value.intent === "clear") {
      await db.delete(cardCheckins).where(and(eq(cardCheckins.cardId, card.id), eq(cardCheckins.userId, userId)));
    } else {
      const values = { ...value.checkin, updatedAt };
      await db.insert(cardCheckins).values({ cardId: card.id, userId, ...values })
        .onConflictDoUpdate({ target: [cardCheckins.cardId, cardCheckins.userId], set: values });
    }
    return { ok: true as const };
  }
  if (value.intent === "done-all") {
    const found = await db.select({ id: cards.id }).from(cards).where(and(inArray(cards.id, value.cardIds), checkableCard(tripId)));
    // Answers already given, such as a skipped stop, are kept.
    if (found.length) await db.insert(cardCheckins).values(found.map(({ id }) => ({ cardId: id, userId, status: "done" as const, updatedAt })))
      .onConflictDoNothing({ target: [cardCheckins.cardId, cardCheckins.userId] });
    return { ok: true as const };
  }
  const day = await db.select({ id: tripDays.id }).from(tripDays).where(and(eq(tripDays.id, value.dayId), eq(tripDays.tripId, tripId))).get();
  if (!day) return { ok: false as const, error: "This day is no longer on the itinerary." };
  const cardId = crypto.randomUUID();
  await db.batch([
    db.insert(cards).values({ id: cardId, tripId, tripDayId: day.id, type: "location", title: value.title, position: nextCardRank(tripId, day.id) }),
    db.insert(cardCheckins).values({ cardId, userId, status: "done", unplanned: true, updatedAt }),
  ]);
  return { ok: true as const };
}
