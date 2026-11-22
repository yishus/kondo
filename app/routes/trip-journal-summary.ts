import { env } from "cloudflare:workers";
import { data } from "react-router";
import type { Route } from "./+types/trip-journal-summary";
import { getDb } from "../db.server";
import { requireTripOwner } from "../auth.server";
import { resolveTripId } from "../trip-url.server";
import { CardChatError } from "../card-chat.server";
import { approveJournalSummary, discardJournalSummary, generateJournalSummary } from "../journal-summary.server";
import { MAX_JOURNAL_SUMMARY } from "../journal-summary";

type Result = { ok: true; intent: string } | { ok: false; intent: string; error: string };
const reply = (body: Result, status = 200) => data(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function action({ request, params }: Route.ActionArgs) {
  if (request.method !== "POST") return reply({ ok: false, intent: "", error: "Method not allowed." }, 405);
  const db = getDb(env.DB);
  const tripId = await resolveTripId(db, params.tripId);
  const user = await requireTripOwner(request, db, tripId);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  if (intent === "generate") {
    // Paid, cookie-authenticated calls must originate from this application.
    if (request.headers.get("Origin") !== new URL(request.url).origin) return reply({ ok: false, intent, error: "Please ask from this app." }, 403);
    const apiKey = (env as typeof env & { OPENAI_API_KEY?: string }).OPENAI_API_KEY?.trim();
    if (!apiKey) return reply({ ok: false, intent, error: "Summaries are not configured yet. Add OPENAI_API_KEY to the server to enable them." }, 503);
    try {
      await generateJournalSummary(db, { apiKey, tripId, userId: user.id, signal: request.signal });
      return reply({ ok: true, intent });
    } catch (error) {
      if (error instanceof CardChatError) return reply({ ok: false, intent, error: error.message }, error.status);
      throw error;
    }
  }
  if (intent === "approve") {
    const summary = String(form.get("summary") ?? "").trim();
    if (!summary || summary.length > MAX_JOURNAL_SUMMARY) return reply({ ok: false, intent, error: `Keep the summary between 1 and ${MAX_JOURNAL_SUMMARY} characters.` }, 400);
    if (!await approveJournalSummary(db, tripId, user.id, summary)) return reply({ ok: false, intent, error: "This summary was removed. Summarize your journal again." }, 404);
    return reply({ ok: true, intent });
  }
  if (intent === "discard") {
    await discardJournalSummary(db, tripId, user.id);
    return reply({ ok: true, intent });
  }
  return reply({ ok: false, intent, error: "Unknown action." }, 400);
}
