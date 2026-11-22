import { env } from "cloudflare:workers";
import { data } from "react-router";
import type { Route } from "./+types/trip-checkins";
import { getDb } from "../db.server";
import { requireTripOwner } from "../auth.server";
import { resolveTripId } from "../trip-url.server";
import { saveCheckin } from "../checkins.server";

export async function action({ request, params }: Route.ActionArgs) {
  if (request.method !== "POST") return data({ ok: false as const, error: "Method not allowed." }, { status: 405 });
  const db = getDb(env.DB);
  const tripId = await resolveTripId(db, params.tripId);
  const user = await requireTripOwner(request, db, tripId);
  const result = await saveCheckin(db, tripId, user.id, await request.formData());
  return data(result, { status: result.ok ? 200 : 400, headers: { "Cache-Control": "private, no-store" } });
}
