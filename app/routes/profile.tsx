import { env } from "cloudflare:workers";
import { data, useFetcher } from "react-router";
import type { Route } from "./+types/profile";
import { requireUser } from "../auth.server";
import { getDb } from "../db.server";
import { AppShell } from "../components/app-shell";
import { loadTravelProfile, saveTravelProfile } from "../travel-profile.server";
import { MAX_HARD_CONSTRAINTS, MAX_TRAVEL_STYLE, readTravelProfile, travelBudgets, travelInterests, travelPaces } from "../travel-profile";

export function meta() { return [{ title: "Travel style · Kondo" }]; }

export const headers = () => ({ "Cache-Control": "private, no-store" });

export async function loader({ request }: Route.LoaderArgs) {
  const currentUser = await requireUser(request);
  const profile = await loadTravelProfile(getDb(env.DB), currentUser.id);
  return data({ currentUser, profile }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function action({ request }: Route.ActionArgs) {
  const currentUser = await requireUser(request);
  const result = readTravelProfile(await request.formData());
  if (!result.ok) return data(result, { status: 400 });
  await saveTravelProfile(getDb(env.DB), currentUser.id, result.profile);
  return { ok: true as const, savedAt: Date.now() };
}

const fieldClass = "w-full min-w-0 py-2 px-2.5 border border-border rounded-md bg-surface text-foreground text-[14px] leading-[1.55] [outline:none] transition-[border-color] duration-150 [&:hover:not(:disabled)]:border-input focus-visible:border-primary focus-visible:[outline:1px_solid_var(--primary)] focus-visible:outline-offset-0 disabled:opacity-[.5]";
const chipClass = "inline-flex min-h-9 cursor-pointer items-center rounded-full border border-border bg-surface px-3 text-[13px] text-secondary-foreground transition-[background-color,border-color] duration-150 hover:bg-muted has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:outline-2 has-focus-visible:outline-primary has-focus-visible:outline-offset-2 [&_input]:sr-only";
const headingClass = "text-[14px] font-medium text-foreground";
const hintClass = "mt-1 text-[12px] leading-[1.6] text-muted-foreground";

export default function Profile({ loaderData }: Route.ComponentProps) {
  const { currentUser, profile } = loaderData;
  const fetcher = useFetcher<typeof action>();
  const busy = fetcher.state !== "idle";
  return <AppShell user={currentUser}>
    <div className="mx-auto grid max-w-2xl gap-2">
      <h1 className="text-[22px] font-semibold tracking-[-.02em]">Your travel style</h1>
      <p className="text-[14px] leading-[1.6] text-muted-foreground">Sol uses this to suggest places you'll actually like. On trips you share, Sol blends everyone's style, so your co-owners' trip chats use it too.</p>
      <fetcher.Form method="post" className="mt-6 grid gap-8">
        <label className="grid gap-1.5">
          <span className={headingClass}>In your own words</span>
          <span className={hintClass}>What makes a great travel day for you? What do you seek out, and what do you avoid?</span>
          <textarea name="style" rows={7} maxLength={MAX_TRAVEL_STYLE} defaultValue={profile.style} disabled={busy} className={`${fieldClass} mt-1.5`}
            placeholder="I love long day hikes and finding small family-run restaurants. I'd rather see one neighbourhood properly than rush between sights. Not a big museum person, but I'll go for a great modern art gallery. Happy to splurge on one memorable dinner per trip." />
        </label>

        <fieldset className="grid gap-2.5">
          <legend className={`${headingClass} mb-2.5`}>Pace</legend>
          <div className="flex flex-wrap gap-2">
            {Object.entries({ "": "No preference", ...travelPaces }).map(([value, label]) =>
              <label key={value} className={chipClass}><input type="radio" name="pace" value={value} defaultChecked={(profile.pace ?? "") === value} disabled={busy} />{label}</label>)}
          </div>
        </fieldset>

        <fieldset className="grid gap-2.5">
          <legend className={`${headingClass} mb-2.5`}>Budget</legend>
          <div className="flex flex-wrap gap-2">
            {Object.entries({ "": "No preference", ...travelBudgets }).map(([value, label]) =>
              <label key={value} className={chipClass}><input type="radio" name="budget" value={value} defaultChecked={(profile.budget ?? "") === value} disabled={busy} />{label}</label>)}
          </div>
        </fieldset>

        <fieldset className="grid gap-2.5">
          <legend className={`${headingClass} mb-2.5`}>Interests</legend>
          <div className="flex flex-wrap gap-2">
            {Object.entries(travelInterests).map(([value, label]) =>
              <label key={value} className={chipClass}><input type="checkbox" name="interests" value={value} defaultChecked={profile.interests.includes(value)} disabled={busy} />{label}</label>)}
          </div>
        </fieldset>

        <label className="grid gap-1.5">
          <span className={headingClass}>Must-knows</span>
          <span className={hintClass}>Dietary needs, mobility, fears, anything Sol should never plan around. These are always respected, even in group plans.</span>
          <textarea name="hardConstraints" rows={3} maxLength={MAX_HARD_CONSTRAINTS} defaultValue={profile.hardConstraints} disabled={busy} className={`${fieldClass} mt-1.5`}
            placeholder="Vegetarian. Not comfortable with heights or narrow ridges." />
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={busy} className="inline-flex min-h-9 items-center justify-center rounded-md bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition-[background-color] duration-150 [&:hover:not(:disabled)]:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-[.45]">
            {busy ? "Saving…" : "Save travel style"}
          </button>
          {!busy && fetcher.data && (fetcher.data.ok
            ? <p role="status" className="text-xs text-success">Saved. Sol will use this in your trip chats.</p>
            : <p role="alert" className="text-sm text-destructive">{fetcher.data.error}</p>)}
        </div>
      </fetcher.Form>
    </div>
  </AppShell>;
}
