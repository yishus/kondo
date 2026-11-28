import { eq, inArray, sql } from "drizzle-orm";

import type { Database } from "./db.server";
import { tripOwners, user } from "./db/schema";

function normalizeOwnerEmail(rawEmail: string) {
  const email = rawEmail.trim().toLowerCase();
  return email && email.length <= 320 && email.includes("@") ? email : null;
}

/** Resolve co-owner emails to accounts, failing on the first unusable email. */
export async function findOwnerAccounts(db: Database, rawEmails: string[]) {
  const emails: string[] = [];
  for (const rawEmail of rawEmails) {
    const email = normalizeOwnerEmail(rawEmail);
    if (!email) {
      return { ok: false as const, error: `“${rawEmail.trim()}” is not a valid account email.` };
    }
    if (!emails.includes(email)) emails.push(email);
  }
  if (!emails.length) return { ok: true as const, accounts: [] };

  const accounts = await db
    .select({ id: user.id, email: user.email })
    .from(user)
    .where(inArray(sql<string>`lower(${user.email})`, emails));
  const found = new Set(accounts.map((account) => account.email.toLowerCase()));
  const missing = emails.find((email) => !found.has(email));
  if (missing) {
    return { ok: false as const, error: `No Kondo account exists for ${missing} yet.` };
  }

  return { ok: true as const, accounts };
}

export async function addTripOwner(
  db: Database,
  tripId: string,
  rawEmail: string,
) {
  const email = normalizeOwnerEmail(rawEmail);
  if (!email) {
    return { ok: false as const, error: "Enter a valid account email." };
  }

  const [newOwner] = await db
    .select({ id: user.id, name: user.name, email: user.email })
    .from(user)
    .where(sql`lower(${user.email}) = ${email}`)
    .limit(1);

  if (!newOwner) {
    return {
      ok: false as const,
      error: "No Kondo account exists for that email yet.",
    };
  }

  const inserted = await db
    .insert(tripOwners)
    .values({ tripId, userId: newOwner.id })
    .onConflictDoNothing()
    .returning({ userId: tripOwners.userId });

  if (!inserted.length) {
    return {
      ok: false as const,
      error: `${newOwner.email} is already an owner of this trip.`,
    };
  }

  return { ok: true as const, owner: newOwner };
}

export async function listTripOwners(db: Database, tripId: string) {
  return db
    .select({ id: user.id, name: user.name, email: user.email })
    .from(tripOwners)
    .innerJoin(user, eq(user.id, tripOwners.userId))
    .where(eq(tripOwners.tripId, tripId))
    .orderBy(user.name, user.email);
}
