import { env } from "cloudflare:workers";
import { data, Link } from "react-router";
import type { Route } from "./+types/trip-review";
import { getDb } from "../db.server";
import { getLiveTripPage } from "../trip-page.server";
import { loadJournalSummaryState } from "../journal-summary.server";
import { JournalSummaryCard } from "../components/journal-summary-card";
import { useLiveTrip } from "./trip-live-layout";
import { DayChecklist } from "../components/live-checkins";
import { Icon } from "../components/icon";
import { isCheckable } from "../checkins";

export function meta() { return [{ title: "Trip review · Kondo" }]; }

export const headers = () => ({ "Cache-Control": "private, no-store" });

export async function loader({ request, params, context }: Route.LoaderArgs) {
  // The layout's shared page load authenticates ownership for this request.
  const { trip, currentUser } = await getLiveTripPage(context, request, params.tripId);
  return data(await loadJournalSummaryState(getDb(env.DB), trip.id, currentUser.id), { headers: { "Cache-Control": "private, no-store" } });
}

/** D: every started day's stops in one place, for catching up during or after the trip. */
export default function TripReview({ loaderData }: Route.ComponentProps) {
  const { timingColumns, checkins, companionCheckins, focus, base } = useLiveTrip();
  const action = `${base}/live/checkins`;
  const days = timingColumns.map((day, index) => ({ day, number: index + 1 }))
    .filter(({ day }) => day.date && day.date <= focus.date && day.cards.some(isCheckable));
  const stops = days.flatMap(({ day }) => day.cards.filter(isCheckable));
  const answered = stops.filter((card) => checkins[card.id]).length;
  const tripOver = timingColumns.every((day) => !day.date || day.date < focus.date);
  return <section aria-labelledby="trip-review-heading">
    <h2 id="trip-review-heading" className="text-lg font-semibold">{tripOver ? "How was the trip?" : "Catch up on your trip"}</h2>
    <p className="mt-1 text-sm text-muted-foreground">
      {stops.length ? `${answered} of ${stops.length} stops marked. Mark what you actually did, skipped, or loved.` : "Nothing to review yet. Days appear here once they've started."}
    </p>
    {answered > 0 && <Link to="/profile" className="mt-4 flex items-start gap-3 rounded-xl border border-border bg-surface p-4 hover:bg-muted">
      <Icon name="sparkle" width="18" height="18" className="mt-0.5 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-medium">Update your travel style</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">Sol can suggest changes to your travel style based on what you marked.</span>
      </span>
      <Icon name="chevron" width="16" height="16" className="mt-1 shrink-0 text-muted-foreground" />
    </Link>}
    <JournalSummaryCard action={`${base}/live/journal-summary`} {...loaderData} />
    <div className="mt-6 grid gap-6">
      {[...days].reverse().map(({ day, number }) => <section key={day.id} aria-labelledby={`review-day-${day.id}`} className="rounded-xl border border-border bg-surface p-4">
        <h3 id={`review-day-${day.id}`} className="mb-3 text-[15px] font-semibold">Day {number} <span className="font-normal text-muted-foreground">· {day.date}</span></h3>
        <DayChecklist action={action} day={day} checkins={checkins} companions={companionCheckins} />
      </section>)}
    </div>
  </section>;
}
