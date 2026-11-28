import { eq } from "drizzle-orm";
import { redirect } from "react-router";
import { v7 as uuidv7 } from "uuid";
import type { Database } from "./db.server";
import { tripDays, tripOwners, trips } from "./db/schema";
import { newTripCode } from "./trip-code";

// Callers still authorize ownership against the resolved internal UUID.
export function tripIdentifierWhere(identifier: string) {
  return /^[23456789abcdefghijkmnpqrstuvwxyz]{8}$/.test(identifier)
    ? eq(trips.code, identifier) : eq(trips.id, identifier);
}

export async function resolveTripId(db: Database, identifier: string) {
  if (!/^[23456789abcdefghijkmnpqrstuvwxyz]{8}$/.test(identifier)) return identifier;
  const [trip] = await db.select({ id: trips.id }).from(trips)
    .where(eq(trips.code, identifier)).limit(1);
  if (!trip) throw new Response("Trip not found", { status: 404 });
  return trip.id;
}

export function redirectLegacyTripUrl(request: Request, trip: { id: string; code: string | null }) {
  if (!trip.code || !["GET", "HEAD"].includes(request.method)) return;
  const url = new URL(request.url);
  const prefix = `/trips/${encodeURIComponent(trip.id)}`;
  const pathname = url.pathname.replace(/\.data$/, "");
  if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return;
  throw redirect(`/trips/${trip.code}${pathname.slice(prefix.length)}${url.search}`, 308);
}

export async function createTrip(
  db: Database,
  details: { title: string; timezone: string | null },
  userId: string,
  { dates = [], coOwnerIds = [], generateCode = newTripCode }: {
    dates?: string[];
    coOwnerIds?: string[];
    generateCode?: () => string;
  } = {},
) {
  const id = uuidv7();
  const ownerIds = [...new Set([userId, ...coOwnerIds])];
  const days = dates.map((tripDate) => ({ id: uuidv7(), tripId: id, tripDate }));
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCode();
    try {
      // The trip, its owners and its days are saved together or not at all.
      await db.batch([
        db.insert(trips).values({ id, code, ...details }),
        // One row per statement keeps each query under D1's bound-parameter limit.
        ...ownerIds.map((ownerId) => db.insert(tripOwners).values({ tripId: id, userId: ownerId })),
        ...days.map((day) => db.insert(tripDays).values(day)),
      ]);
      return { id, code };
    } catch (error) {
      // Only retry code collisions; other database failures must surface.
      const [collision] = await db.select({ id: trips.id }).from(trips)
        .where(eq(trips.code, code)).limit(1);
      if (!collision || attempt === 4) throw error;
    }
  }
  throw new Error("Could not allocate a trip code");
}
