import { asc, eq } from "drizzle-orm";
import type { Database } from "./db.server";
import { tripOwners, user, userTravelProfiles } from "./db/schema";
import { emptyTravelProfile, isEmptyTravelProfile, travelBudgets, travelInterests, travelPaces, type TravelProfile } from "./travel-profile";

const profileColumns = {
  style: userTravelProfiles.style, pace: userTravelProfiles.pace, budget: userTravelProfiles.budget,
  interests: userTravelProfiles.interests, hardConstraints: userTravelProfiles.hardConstraints,
};

export async function loadTravelProfile(db: Database, userId: string): Promise<TravelProfile> {
  const row = await db.select(profileColumns).from(userTravelProfiles).where(eq(userTravelProfiles.userId, userId)).get();
  return row ?? emptyTravelProfile;
}

export async function saveTravelProfile(db: Database, userId: string, profile: TravelProfile) {
  const values = { ...profile, updatedAt: new Date().toISOString() };
  await db.insert(userTravelProfiles).values({ userId, ...values })
    .onConflictDoUpdate({ target: userTravelProfiles.userId, set: values });
}

/**
 * Every owner's profile for the planning chat, in readable labels. Called after
 * ownership authorization. Profiles are loaded per request rather than stored in
 * the shared trip context snapshot, which profile edits do not invalidate.
 */
export async function loadTripTravelers(db: Database, tripId: string, askingUserId: string) {
  const rows = await db.select({ id: user.id, name: user.name, ...profileColumns })
    .from(tripOwners)
    .innerJoin(user, eq(user.id, tripOwners.userId))
    .leftJoin(userTravelProfiles, eq(userTravelProfiles.userId, tripOwners.userId))
    .where(eq(tripOwners.tripId, tripId))
    .orderBy(asc(tripOwners.createdAt), asc(user.id));
  return rows.map(({ id, name, style, pace, budget, interests, hardConstraints }) => {
    const profile = { style: style ?? "", pace, budget, interests: interests ?? [], hardConstraints: hardConstraints ?? "" };
    return {
      name, asking: id === askingUserId,
      profile: isEmptyTravelProfile(profile) ? null : {
        travelStyle: profile.style,
        pace: profile.pace ? travelPaces[profile.pace] : null,
        budget: profile.budget ? travelBudgets[profile.budget] : null,
        interests: profile.interests.map((key) => travelInterests[key as keyof typeof travelInterests] ?? key),
        hardConstraints: profile.hardConstraints,
      },
    };
  });
}

export type TripTravelers = Awaited<ReturnType<typeof loadTripTravelers>>;
