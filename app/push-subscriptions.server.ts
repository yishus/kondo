import { env } from "cloudflare:workers";
import { and, eq, inArray } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import type { Database } from "./db.server";
import { pushSubscriptions, tripOwners } from "./db/schema";
import { isPushServiceEndpoint, sendPush, type PushMessage, type VapidKeys } from "./web-push.server";

/** VAPID keys and subject, or null when push is not configured. */
export function vapidKeys(): VapidKeys | null {
  const vars = env as typeof env & { VAPID_PUBLIC_KEY?: string; VAPID_PRIVATE_KEY?: string; VAPID_SUBJECT?: string; BETTER_AUTH_URL?: string };
  const publicKey = vars.VAPID_PUBLIC_KEY?.trim();
  const privateKey = vars.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  // Push services want a contact: a mailto: address or an https: URL (Apple rejects others).
  const subject = vars.VAPID_SUBJECT?.trim() || vars.BETTER_AUTH_URL?.trim() || "https://localhost";
  return { publicKey, privateKey, subject };
}

export function vapidPublicKey() {
  return vapidKeys()?.publicKey ?? null;
}

export async function savePushSubscription(db: Database, userId: string, input: { endpoint: string; p256dh: string; auth: string; userAgent: string }) {
  const endpoint = input.endpoint.trim();
  if (endpoint.length > 2048 || !isPushServiceEndpoint(endpoint)) return { ok: false as const, error: "This browser’s push service isn’t supported." };
  if (!/^[A-Za-z0-9_-]{80,100}$/.test(input.p256dh) || !/^[A-Za-z0-9_-]{16,32}$/.test(input.auth)) {
    return { ok: false as const, error: "That subscription is missing its keys." };
  }
  const values = { userId, p256dh: input.p256dh, auth: input.auth, userAgent: input.userAgent.slice(0, 300) };
  await db.insert(pushSubscriptions).values({ id: uuidv7(), endpoint, ...values })
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: values });
  return { ok: true as const };
}

export async function deletePushSubscription(db: Database, userId: string, endpoint: string) {
  await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.userId, userId)));
}

/** Send to every device of these users; dead subscriptions are removed. Never throws. */
export async function pushToUsers(db: Database, userIds: string[], message: PushMessage) {
  const keys = vapidKeys();
  if (!keys || !userIds.length) return { sent: 0, failed: 0 };
  const subscriptions = await db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, userIds));
  let sent = 0;
  let failed = 0;
  await Promise.all(subscriptions.map(async (subscription) => {
    try {
      const result = await sendPush(subscription, message, keys);
      if (result.ok) sent++;
      else {
        failed++;
        if (result.gone) await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, subscription.id));
        else console.error("Push rejected", result.status, new URL(subscription.endpoint).hostname);
      }
    } catch (error) {
      failed++;
      console.error("Could not send push", error);
    }
  }));
  return { sent, failed };
}

export async function pushToTripOwners(db: Database, tripId: string, message: PushMessage) {
  const owners = await db.select({ userId: tripOwners.userId }).from(tripOwners).where(eq(tripOwners.tripId, tripId));
  return pushToUsers(db, owners.map((owner) => owner.userId), message);
}
