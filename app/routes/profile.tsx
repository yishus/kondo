import { env } from "cloudflare:workers";
import { useEffect, useRef, useState } from "react";
import { data, useFetcher } from "react-router";
import type { Route } from "./+types/profile";
import { requireUser } from "../auth.server";
import { getDb } from "../db.server";
import { AppShell } from "../components/app-shell";
import { Icon } from "../components/icon";
import { CardChatError } from "../card-chat.server";
import { loadTravelProfile, saveTravelProfile } from "../travel-profile.server";
import { generateProfileSuggestions, loadPendingSuggestions, resolveSuggestions } from "../profile-suggestions.server";
import { MAX_HARD_CONSTRAINTS, MAX_TRAVEL_STYLE, readTravelProfile, travelBudgets, travelInterests, travelPaces, type TravelProfile } from "../travel-profile";
import { applySuggestion, describeSuggestion, type ProfileSuggestion } from "../profile-suggestions";
import { vapidPublicKey } from "../push-subscriptions.server";
import { NotificationSettings } from "../components/notification-settings";

export function meta() { return [{ title: "Travel style · Kondo" }]; }

export const headers = () => ({ "Cache-Control": "private, no-store" });

const apiKey = () => (env as typeof env & { OPENAI_API_KEY?: string }).OPENAI_API_KEY?.trim() ?? "";

export async function loader({ request }: Route.LoaderArgs) {
  const currentUser = await requireUser(request);
  const db = getDb(env.DB);
  const [profile, suggestions] = await Promise.all([loadTravelProfile(db, currentUser.id), loadPendingSuggestions(db, currentUser.id)]);
  return data({ currentUser, profile, suggestions, canSuggest: Boolean(apiKey()), vapidPublicKey: vapidPublicKey() }, { headers: { "Cache-Control": "private, no-store" } });
}

type ActionResult = { ok: true; intent: string; count?: number } | { ok: false; intent: string; error: string };

export async function action({ request }: Route.ActionArgs) {
  const currentUser = await requireUser(request);
  const db = getDb(env.DB);
  const form = await request.formData();
  const intent = form.get("intent") ?? "save";
  const reply = (body: ActionResult, status = 200) => data(body, { status });
  if (intent === "save") {
    const result = readTravelProfile(form);
    if (!result.ok) return reply({ ...result, intent }, 400);
    await saveTravelProfile(db, currentUser.id, result.profile);
    const accepted = form.getAll("acceptedSuggestion").filter((value): value is string => typeof value === "string");
    await resolveSuggestions(db, currentUser.id, accepted, "accepted");
    return reply({ ok: true, intent });
  }
  if (intent === "dismiss") {
    const id = form.get("id");
    if (typeof id !== "string" || !id) return reply({ ok: false, intent, error: "Choose a suggestion." }, 400);
    await resolveSuggestions(db, currentUser.id, [id], "dismissed");
    return reply({ ok: true, intent });
  }
  if (intent === "suggest") {
    if (request.headers.get("Origin") !== new URL(request.url).origin) return reply({ ok: false, intent, error: "Please ask from this app." }, 403);
    const key = apiKey();
    if (!key) return reply({ ok: false, intent, error: "Suggestions are not configured yet. Add OPENAI_API_KEY to the server to enable them." }, 503);
    try {
      const profile = await loadTravelProfile(db, currentUser.id);
      const suggestions = await generateProfileSuggestions(db, { apiKey: key, userId: currentUser.id, profile, signal: request.signal });
      return reply({ ok: true, intent, count: suggestions.length });
    } catch (error) {
      if (error instanceof CardChatError) return reply({ ok: false, intent, error: error.message }, error.status);
      throw error;
    }
  }
  return reply({ ok: false, intent: String(intent), error: "Unknown action." }, 400);
}

const fieldClass = "w-full min-w-0 py-2 px-2.5 border border-border rounded-md bg-surface text-foreground text-[14px] leading-[1.55] [outline:none] transition-[border-color] duration-150 [&:hover:not(:disabled)]:border-input focus-visible:border-primary focus-visible:[outline:1px_solid_var(--primary)] focus-visible:outline-offset-0 disabled:opacity-[.5]";
const chipClass = "inline-flex min-h-9 cursor-pointer items-center rounded-full border border-border bg-surface px-3 text-[13px] text-secondary-foreground transition-[background-color,border-color] duration-150 hover:bg-muted has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:outline-2 has-focus-visible:outline-primary has-focus-visible:outline-offset-2 [&_input]:sr-only";
const headingClass = "text-[14px] font-medium text-foreground";
const hintClass = "mt-1 text-[12px] leading-[1.6] text-muted-foreground";
const primaryButton = "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition-[background-color] duration-150 [&:hover:not(:disabled)]:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-[.45]";
const secondaryButton = "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3 text-[13px] font-medium text-secondary-foreground transition-[background-color] duration-150 [&:hover:not(:disabled)]:bg-muted [&:hover:not(:disabled)]:text-foreground disabled:cursor-not-allowed disabled:opacity-[.45]";

function Suggestions({ suggestions, canSuggest, applied, onAccept }: {
  suggestions: ProfileSuggestion[]; canSuggest: boolean; applied: Set<string>; onAccept: (suggestion: ProfileSuggestion) => string | null;
}) {
  const suggest = useFetcher<typeof action>();
  const dismiss = useFetcher<typeof action>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Accept replaces its own button, so keep keyboard focus on the confirmation.
  const [focusId, setFocusId] = useState<string | null>(null);
  useEffect(() => {
    if (!focusId) return;
    document.getElementById(`suggestion-applied-${focusId}`)?.focus();
    setFocusId(null);
  }, [focusId]);
  const busy = suggest.state !== "idle";
  const dismissing = dismiss.state !== "idle" ? dismiss.formData?.get("id") : null;
  const visible = suggestions.filter((suggestion) => suggestion.id !== dismissing);
  const result = !busy ? suggest.data : undefined;
  return <section aria-labelledby="suggestions-heading" className="mt-6 rounded-xl border border-border bg-surface p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1 basis-64">
        <h2 id="suggestions-heading" className="flex items-center gap-1.5 text-[15px] font-medium"><Icon name="sparkle" width="16" height="16" />Learn from your trips</h2>
        <p className={hintClass}>Sol looks at your trips, what you marked as went, skipped, or loved, and journal summaries you've approved, then suggests changes. Nothing changes until you accept a suggestion and save.</p>
      </div>
    </div>
    {canSuggest && <suggest.Form method="post" className="mt-3 grid gap-3">
      <input type="hidden" name="intent" value="suggest" />
      <button type="submit" disabled={busy} className={`${secondaryButton} justify-self-start`}>{busy ? "Looking through your trips…" : visible.length ? "Suggest again" : "Suggest changes"}</button>
    </suggest.Form>}
    {!canSuggest && <p className="mt-3 text-xs text-muted-foreground">Suggestions need OPENAI_API_KEY on the server.</p>}
    {result && !result.ok && <p role="alert" className="mt-3 text-sm text-destructive">{result.error}</p>}
    {result?.ok && result.count === 0 && <p role="status" className="mt-3 text-sm text-muted-foreground">Nothing new to suggest. Your travel style already matches your trips.</p>}
    {visible.length > 0 && <ul className="mt-4 grid gap-2.5" aria-busy={busy}>
      {visible.map((suggestion) => {
        const isApplied = applied.has(suggestion.id);
        return <li key={suggestion.id} className="rounded-lg bg-muted p-3">
          <p className="text-[14px] leading-normal wrap-anywhere">{describeSuggestion(suggestion)}</p>
          {suggestion.reason && <p className="mt-1 text-[12px] leading-[1.6] text-muted-foreground wrap-anywhere">{suggestion.reason}</p>}
          {isApplied
            ? <p id={`suggestion-applied-${suggestion.id}`} tabIndex={-1} role="status" className="mt-2.5 flex items-center gap-1.5 text-xs text-success focus:outline-none"><Icon name="check" width="14" height="14" />Added below. Save to keep it.</p>
            : <div className="mt-2.5 flex flex-wrap gap-2">
              <button type="button" className={primaryButton} disabled={busy} onClick={() => {
                const error = onAccept(suggestion);
                setErrors((current) => ({ ...current, [suggestion.id]: error ?? "" }));
                if (!error) setFocusId(suggestion.id);
              }}><Icon name="check" width="14" height="14" />Accept</button>
              <button type="button" className={secondaryButton} disabled={busy}
                onClick={() => dismiss.submit({ intent: "dismiss", id: suggestion.id }, { method: "post" })}>Dismiss</button>
            </div>}
          {errors[suggestion.id] && <p role="alert" className="mt-2 text-sm text-destructive">{errors[suggestion.id]}</p>}
        </li>;
      })}
    </ul>}
    {dismiss.state === "idle" && dismiss.data && !dismiss.data.ok && <p role="alert" className="mt-3 text-sm text-destructive">{dismiss.data.error}</p>}
  </section>;
}

export default function Profile({ loaderData }: Route.ComponentProps) {
  const { currentUser, profile, suggestions, canSuggest, vapidPublicKey } = loaderData;
  const fetcher = useFetcher<typeof action>();
  const [draft, setDraft] = useState<TravelProfile>(profile);
  const [applied, setApplied] = useState<Set<string>>(() => new Set());
  const busy = fetcher.state !== "idle";
  const saved = !busy && fetcher.data?.intent === "save" ? fetcher.data : undefined;
  // A save revalidates the loader; the saved profile becomes the new draft once
  // per save, so later revalidations (such as a dismissal) keep unsaved edits.
  const handledSave = useRef<unknown>(null);
  useEffect(() => {
    if (fetcher.state !== "idle" || fetcher.data?.intent !== "save" || !fetcher.data.ok || handledSave.current === fetcher.data) return;
    handledSave.current = fetcher.data;
    setDraft(profile);
    setApplied(new Set());
  }, [fetcher.state, fetcher.data, profile]);
  const update = (changes: Partial<TravelProfile>) => setDraft((current) => ({ ...current, ...changes }));
  const accept = (suggestion: ProfileSuggestion) => {
    const next = applySuggestion(draft, suggestion);
    if (!next) return `Your travel style would be over ${MAX_TRAVEL_STYLE} characters. Shorten it first.`;
    setDraft(next);
    setApplied((current) => new Set(current).add(suggestion.id));
    return null;
  };
  const pendingApplied = suggestions.filter((suggestion) => applied.has(suggestion.id));
  return <AppShell user={currentUser}>
    <div className="mx-auto grid max-w-2xl gap-2">
      <h1 className="text-[22px] font-semibold tracking-[-.02em]">Your travel style</h1>
      <p className="text-[14px] leading-[1.6] text-muted-foreground">Sol uses this to suggest places you'll actually like. On trips you share, Sol blends everyone's style, so your co-owners' trip chats use it too.</p>
      <Suggestions suggestions={suggestions} canSuggest={canSuggest} applied={applied} onAccept={accept} />
      <fetcher.Form method="post" className="mt-6 grid gap-8">
        <input type="hidden" name="intent" value="save" />
        {pendingApplied.map((suggestion) => <input key={suggestion.id} type="hidden" name="acceptedSuggestion" value={suggestion.id} />)}
        <label className="grid gap-1.5">
          <span className={headingClass}>In your own words</span>
          <span className={hintClass}>What makes a great travel day for you? What do you seek out, and what do you avoid?</span>
          <textarea name="style" rows={7} maxLength={MAX_TRAVEL_STYLE} value={draft.style} onChange={(event) => update({ style: event.target.value })} disabled={busy} className={`${fieldClass} mt-1.5`}
            placeholder="I love long day hikes and finding small family-run restaurants. I'd rather see one neighbourhood properly than rush between sights. Not a big museum person, but I'll go for a great modern art gallery. Happy to splurge on one memorable dinner per trip." />
        </label>

        <fieldset className="grid gap-2.5">
          <legend className={`${headingClass} mb-2.5`}>Pace</legend>
          <div className="flex flex-wrap gap-2">
            {Object.entries({ "": "No preference", ...travelPaces }).map(([value, label]) =>
              <label key={value} className={chipClass}><input type="radio" name="pace" value={value} checked={(draft.pace ?? "") === value} onChange={() => update({ pace: (value || null) as TravelProfile["pace"] })} disabled={busy} />{label}</label>)}
          </div>
        </fieldset>

        <fieldset className="grid gap-2.5">
          <legend className={`${headingClass} mb-2.5`}>Budget</legend>
          <div className="flex flex-wrap gap-2">
            {Object.entries({ "": "No preference", ...travelBudgets }).map(([value, label]) =>
              <label key={value} className={chipClass}><input type="radio" name="budget" value={value} checked={(draft.budget ?? "") === value} onChange={() => update({ budget: (value || null) as TravelProfile["budget"] })} disabled={busy} />{label}</label>)}
          </div>
        </fieldset>

        <fieldset className="grid gap-2.5">
          <legend className={`${headingClass} mb-2.5`}>Interests</legend>
          <div className="flex flex-wrap gap-2">
            {Object.entries(travelInterests).map(([value, label]) =>
              <label key={value} className={chipClass}><input type="checkbox" name="interests" value={value} checked={draft.interests.includes(value)} disabled={busy}
                onChange={(event) => update({ interests: event.target.checked ? [...draft.interests, value] : draft.interests.filter((interest) => interest !== value) })} />{label}</label>)}
          </div>
        </fieldset>

        <label className="grid gap-1.5">
          <span className={headingClass}>Must-knows</span>
          <span className={hintClass}>Dietary needs, mobility, fears, anything Sol should never plan around. These are always respected, even in group plans.</span>
          <textarea name="hardConstraints" rows={3} maxLength={MAX_HARD_CONSTRAINTS} value={draft.hardConstraints} onChange={(event) => update({ hardConstraints: event.target.value })} disabled={busy} className={`${fieldClass} mt-1.5`}
            placeholder="Vegetarian. Not comfortable with heights or narrow ridges." />
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={busy} className={primaryButton}>{busy ? "Saving…" : "Save travel style"}</button>
          {pendingApplied.length > 0 && !busy && <p className="text-xs text-muted-foreground">{pendingApplied.length === 1 ? "1 accepted suggestion" : `${pendingApplied.length} accepted suggestions`} not saved yet.</p>}
          {saved && (saved.ok
            ? <p role="status" className="text-xs text-success">Saved. Sol will use this in your trip chats.</p>
            : <p role="alert" className="text-sm text-destructive">{saved.error}</p>)}
        </div>
      </fetcher.Form>
      <NotificationSettings vapidPublicKey={vapidPublicKey} />
    </div>
  </AppShell>;
}
