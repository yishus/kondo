import { env } from "cloudflare:workers";
import { data } from "react-router";

import type { Route } from "./+types/push";
import { requireUser } from "../auth.server";
import { getDb } from "../db.server";
import { deletePushSubscription, pushToUsers, savePushSubscription, vapidKeys } from "../push-subscriptions.server";

function field(form: FormData, key: string) {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
}

/** Subscribe, unsubscribe or test this device's push notifications. */
export async function action({ request }: Route.ActionArgs) {
  const currentUser = await requireUser(request);
  const db = getDb(env.DB);
  const form = await request.formData();
  const intent = field(form, "intent");
  if (!vapidKeys()) return data({ ok: false as const, intent, error: "Notifications aren’t set up on this server." }, { status: 503 });

  if (intent === "subscribe") {
    const result = await savePushSubscription(db, currentUser.id, {
      endpoint: field(form, "endpoint"), p256dh: field(form, "p256dh"), auth: field(form, "auth"),
      userAgent: request.headers.get("user-agent") ?? "",
    });
    return result.ok ? { ok: true as const, intent } : data({ ok: false as const, intent, error: result.error }, { status: 400 });
  }

  if (intent === "unsubscribe") {
    await deletePushSubscription(db, currentUser.id, field(form, "endpoint"));
    return { ok: true as const, intent };
  }

  if (intent === "test") {
    const { sent, failed } = await pushToUsers(db, [currentUser.id], {
      title: "Kondo notifications are on",
      body: "You’ll hear about gate changes, delays and late planes for flights on your trips.",
      url: "/profile",
      tag: "test",
    });
    if (!sent) {
      return data({ ok: false as const, intent, error: failed ? "The push service rejected the test. Turn notifications off and on again." : "No devices have notifications turned on." }, { status: 400 });
    }
    return { ok: true as const, intent, sent };
  }

  return data({ ok: false as const, intent, error: "Unknown action." }, { status: 400 });
}
