import { createTrip } from "../trip-url.server";
import { env } from "cloudflare:workers";
import { asc, eq, max, min } from "drizzle-orm";
import { useState } from "react";
import { data, Link, redirect, useNavigation } from "react-router";

import type { Route } from "./+types/home";
import { requireUser } from "../auth.server";
import { getDb } from "../db.server";
import { tripDays, tripOwners, trips } from "../db/schema";
import { formatTripDates, getTripPeriod, isValidDate, tripDateRange, type TripPeriod } from "../trip-dates";
import { AppShell } from "../components/app-shell";
import { Icon } from "../components/icon";
import { readTimezone } from "../timezones";
import { findOwnerAccounts } from "../trip-owners.server";
import { AddTripDialog, primaryButtonClass } from "../components/add-trip-dialog";
import { loadPostTripNudge } from "../post-trip-nudge.server";
import { PostTripNudge } from "../components/post-trip-nudge";

function formString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

export async function loader({ request }: Route.LoaderArgs) {
  const currentUser = await requireUser(request);
  const db = getDb(env.DB);
  const tripRows = await db
    .select({
      id: trips.id,
      code: trips.code,
      title: trips.title,
      description: trips.description,
      start: min(tripDays.tripDate),
      end: max(tripDays.tripDate),
    })
    .from(trips)
    .innerJoin(
      tripOwners,
      eq(tripOwners.tripId, trips.id),
    )
    .leftJoin(tripDays, eq(tripDays.tripId, trips.id))
    .where(eq(tripOwners.userId, currentUser.id))
    .groupBy(trips.id, trips.title, trips.description)
    .orderBy(asc(trips.id));

  const today = new Date().toISOString().slice(0, 10);
  return {
    trips: tripRows,
    currentUser,
    today,
    nudge: await loadPostTripNudge(db, currentUser.id, tripRows, today),
  };
}

const MAX_NEW_TRIP_DAYS = 60;
const MAX_NEW_TRIP_OWNERS = 20;

type CreateTripField = "title" | "dates" | "timezone" | "owners";

function createTripError(field: CreateTripField, error: string, status = 400) {
  return data({ ok: false as const, field, error }, { status });
}

export async function action({ request }: Route.ActionArgs) {
  const currentUser = await requireUser(request);
  const formData = await request.formData();
  const title = formString(formData, "title").trim();

  if (!title) return createTripError("title", "Enter a title for your trip.");
  if (title.length > 100) return createTripError("title", "Keep the title under 100 characters.");

  const startDate = formString(formData, "startDate");
  const endDate = formString(formData, "endDate") || startDate;
  let dates: string[] = [];
  if (startDate || endDate) {
    if (!startDate) return createTripError("dates", "Add a start date, or clear the end date.");
    if (!isValidDate(startDate) || !isValidDate(endDate)) return createTripError("dates", "Choose valid dates.");
    if (endDate < startDate) return createTripError("dates", "The end date can’t be before the start date.");
    const dayCount = (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 + 1;
    if (dayCount > MAX_NEW_TRIP_DAYS) {
      return createTripError("dates", `Add up to ${MAX_NEW_TRIP_DAYS} days now. You can add more days on the planner.`);
    }
    dates = tripDateRange(startDate, endDate);
  }

  const timezone = readTimezone(formData.get("timezone"));
  if (!timezone.ok) return createTripError("timezone", timezone.error);

  const ownerEmails = formData.getAll("ownerEmail")
    .filter((value): value is string => typeof value === "string" && value.trim() !== "");
  if (ownerEmails.length > MAX_NEW_TRIP_OWNERS) {
    return createTripError("owners", `Add up to ${MAX_NEW_TRIP_OWNERS} owners now. You can add more in trip settings.`);
  }

  const db = getDb(env.DB);
  const owners = await findOwnerAccounts(db, ownerEmails);
  if (!owners.ok) return createTripError("owners", owners.error);

  const trip = await createTrip(db, { title, timezone: timezone.timezone }, currentUser.id, {
    dates,
    coOwnerIds: owners.accounts.map((account) => account.id),
  });
  return redirect(`/trips/${trip.code}`);
}

export function meta() {
  return [
    { title: "Trips | kondo" },
    {
      name: "description",
      content: "Create a trip and organize each day on a simple planning board.",
    },
  ];
}

export default function Home({ actionData, loaderData }: Route.ComponentProps) {
  const navigation = useNavigation();
  const creatingTrip = navigation.state !== "idle"
    && navigation.formMethod === "POST"
    && navigation.formData?.get("intent") === "create-trip";
  const [addTripOpen, setAddTripOpen] = useState(false);
  // Hide an old error once the dialog is closed, until the next submission.
  const [dismissedError, setDismissedError] = useState<typeof actionData>(undefined);
  const addTripError = actionData && actionData !== dismissedError ? actionData : null;
  function closeAddTrip() {
    setAddTripOpen(false);
    setDismissedError(actionData);
  }
  const addTripButton = (
    <button type="button" className={primaryButtonClass} aria-haspopup="dialog" onClick={() => setAddTripOpen(true)}>
      <Icon name="plus" width="16" height="16" />Add trip
    </button>
  );
  const tripsByPeriod: Record<TripPeriod, (typeof loaderData.trips)[number][]> = {
    current: [],
    upcoming: [],
    past: [],
  };
  for (const trip of loaderData.trips) {
    tripsByPeriod[getTripPeriod(trip.start, trip.end, loaderData.today)].push(trip);
  }
  const tripSections: Array<{ id: TripPeriod; title: string; emptyMessage: string }> = [
    { id: "current", title: "Current", emptyMessage: "No trips are happening right now." },
    { id: "upcoming", title: "Upcoming", emptyMessage: "No upcoming trips yet." },
    { id: "past", title: "Past", emptyMessage: "No past trips yet." },
  ];

  return (
    <AppShell user={loaderData.currentUser}>
      <div className="mx-auto max-w-4xl">
        <header className="flex flex-wrap items-center justify-between gap-3 mb-6 [&_h1]:text-[22px] [&_h1]:font-[550] [&_h1]:tracking-[-.035em] [&_h1]:leading-[1.3] [&_h1]:wrap-anywhere">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1>Your trips</h1>
            <span className="flex items-center gap-1.75 text-muted-foreground text-[13px]"><Icon name="trips" width="15" height="15" />{loaderData.trips.length} {loaderData.trips.length === 1 ? "trip" : "trips"}</span>
          </div>
          {addTripButton}
        </header>

        {loaderData.nudge && <PostTripNudge key={`${loaderData.nudge.tripId}:${loaderData.nudge.kind}`} nudge={loaderData.nudge} />}

        <AddTripDialog open={addTripOpen} onClose={closeAddTrip} error={addTripError} submitting={creatingTrip} />

        {loaderData.trips.length === 0 ? (
          <section className="p-[18px_0] text-muted-foreground text-[13px] py-16 text-center">
            <h2 className="text-lg font-semibold">No trips yet</h2>
            <p className="mt-1.5 mb-4 text-sm text-muted-foreground">
              Create your first trip to start planning.
            </p>
            {addTripButton}
          </section>
        ) : (
          <div className="space-y-10" aria-label="Created trips">
            {tripSections.map((section) => {
              const sectionTrips = tripsByPeriod[section.id] ?? [];

              return (
                <section key={section.id} aria-labelledby={`${section.id}-trips-heading`}>
                  <div className="flex items-center gap-2.25 mb-3 [&_h2]:text-secondary-foreground [&_h2]:text-[13px] [&_h2]:font-medium">
                    <h2 id={`${section.id}-trips-heading`}>
                      {section.title}
                    </h2>
                    <span className="inline-grid min-w-5 h-5 place-items-center p-[0_4px] text-muted-foreground text-[12px] font-normal tabular-nums">
                      {sectionTrips.length}
                    </span>
                  </div>
                  {sectionTrips.length === 0 ? (
                    <p className="p-[18px_0] text-muted-foreground text-[13px]">
                      {section.emptyMessage}
                    </p>
                  ) : (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-4">
                      {sectionTrips.map((trip) => (
                        <Link
                          className="block min-w-0 p-4.25 border border-border rounded-[7px] bg-surface transition-[border-color] duration-150 [&:hover]:border-input [&_h3]:text-[14px] [&_h3]:font-medium [&_h3]:wrap-anywhere group"
                          key={trip.id}
                          to={`/trips/${trip.code ?? trip.id}`}
                        >
                          <div className="flex items-center justify-between gap-3 [&_svg]:shrink-0"><h3>
                            {trip.title}
                          </h3><Icon name="arrow" className="text-muted-foreground" width="15" height="15" /></div>
                          <p className="flex items-center gap-1.75 mt-3.5 text-muted-foreground text-[12px]">
                            <Icon name="calendar" width="14" height="14" />
                            {formatTripDates(trip.start, trip.end)}
                          </p>
                          {trip.description && <p className="mt-2 text-sm text-muted-foreground">{trip.description}</p>}
                        </Link>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </AppShell>
  );
}
