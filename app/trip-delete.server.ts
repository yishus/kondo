import { eq } from "drizzle-orm";

import { documentKey } from "./accommodations.server";
import { attachmentStorageKeys, tripAttachmentKey } from "./attachment-storage";
import type { Database } from "./db.server";
import {
  accommodationDocuments, accommodationPlaces, accommodations, cardAttachments, cards,
  journalEntries, journalImages, tripAttachments, trips,
} from "./db/schema";
import { journalImageKey } from "./journal";

// R2 accepts at most 1,000 keys per delete call.
const R2_DELETE_BATCH = 1000;

async function tripStorageKeys(db: Database, tripId: string) {
  const [cardFiles, tripFiles, documents, images] = await Promise.all([
    db.select({ cardId: cardAttachments.cardId, id: cardAttachments.id }).from(cardAttachments)
      .innerJoin(cards, eq(cards.id, cardAttachments.cardId)).where(eq(cards.tripId, tripId)),
    db.select({ id: tripAttachments.id }).from(tripAttachments).where(eq(tripAttachments.tripId, tripId)),
    db.select({ accommodationId: accommodationDocuments.accommodationId, id: accommodationDocuments.id })
      .from(accommodationDocuments)
      .innerJoin(accommodations, eq(accommodations.id, accommodationDocuments.accommodationId))
      .innerJoin(accommodationPlaces, eq(accommodationPlaces.id, accommodations.placeId))
      .where(eq(accommodationPlaces.tripId, tripId)),
    db.select({ entryId: journalImages.entryId, id: journalImages.id }).from(journalImages)
      .innerJoin(journalEntries, eq(journalEntries.id, journalImages.entryId)).where(eq(journalEntries.tripId, tripId)),
  ]);
  return [
    ...cardFiles.flatMap(({ cardId, id }) => attachmentStorageKeys(cardId, id)),
    ...tripFiles.map(({ id }) => tripAttachmentKey(tripId, id)),
    ...documents.map(({ accommodationId, id }) => documentKey(accommodationId, id)),
    ...images.map(({ entryId, id }) => journalImageKey(tripId, entryId, id)),
  ];
}

/** Delete a trip and everything in it. Callers must authorize ownership first. */
export async function deleteTrip(db: Database, bucket: R2Bucket, tripId: string) {
  const keys = await tripStorageKeys(db, tripId);
  const deleted = await db.delete(trips).where(eq(trips.id, tripId)).returning({ id: trips.id });
  if (!deleted.length) return false;

  // Every row cascades with the trip. Remove blobs after the database commits so
  // a database failure cannot destroy files on a surviving trip.
  for (let i = 0; i < keys.length; i += R2_DELETE_BATCH) {
    await bucket.delete(keys.slice(i, i + R2_DELETE_BATCH))
      .catch(() => console.error("Could not clean up files for a deleted trip"));
  }
  return true;
}
