import { useEffect, useRef, useState } from "react";
import { Link, useFetcher } from "react-router";
import { checkinPromptCard, isCheckable, MAX_CHECKIN_NOTE, MAX_UNPLANNED_TITLE, recapDay, skipReasons, type CardCheckin, type CheckinMap, type CompanionCheckins, type SkipReason } from "../checkins";
import type { Card } from "../db/schema";
import { Icon } from "./icon";

type Day = { id: string; date: string | null; cards: Pick<Card, "id" | "type" | "title">[] };
type Focus = Parameters<typeof checkinPromptCard>[1];
type CheckinResult = { ok: true } | { ok: false; error: string };

const pill = "inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-full border border-border bg-surface px-3 text-[13px] font-medium text-secondary-foreground transition-[background-color,border-color] duration-150 hover:bg-muted hover:text-foreground disabled:opacity-[.45] aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground";
const iconButton = "grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground";

// Dismissals are a per-device convenience; storage may be unavailable.
function readStored(key: string) { try { return window.localStorage.getItem(key); } catch { return null; } }
function writeStored(key: string, value: string) { try { window.localStorage.setItem(key, value); } catch { /* ignore */ } }

function checkinForm(cardId: string, checkin: CardCheckin) {
  return { intent: "set", cardId, status: checkin.status, skipReason: checkin.skipReason ?? "", reaction: checkin.reaction ?? "",
    ...(checkin.note !== undefined ? { note: checkin.note } : {}) };
}

/** Pending submissions show immediately; the layout revalidates with saved answers. */
function submittedCheckin(formData: FormData | undefined): CardCheckin | null | undefined {
  if (!formData) return undefined;
  if (formData.get("intent") === "clear") return null;
  const status = formData.get("status");
  if (status !== "done" && status !== "skipped") return undefined;
  const note = formData.get("note");
  return { status, skipReason: (formData.get("skipReason") || null) as SkipReason | null, reaction: (formData.get("reaction") || null) as CardCheckin["reaction"],
    ...(typeof note === "string" ? { note } : {}) };
}

function ReasonChips({ selected, onSelect, disabled }: { selected?: SkipReason | null; onSelect: (reason: SkipReason | null) => void; disabled?: boolean }) {
  return <div className="flex flex-wrap gap-2">
    {(Object.entries(skipReasons) as [SkipReason, string][]).map(([reason, label]) =>
      <button key={reason} type="button" className={pill} aria-pressed={selected === reason} disabled={disabled}
        onClick={() => onSelect(selected === reason ? null : reason)}>{label}</button>)}
  </div>;
}

function Reactions({ selected, onSelect, disabled }: { selected?: CardCheckin["reaction"]; onSelect: (reaction: CardCheckin["reaction"]) => void; disabled?: boolean }) {
  return <div className="flex gap-2">
    <button type="button" className={pill} aria-pressed={selected === "up"} disabled={disabled} onClick={() => onSelect(selected === "up" ? null : "up")}><Icon name="thumbUp" width="16" height="16" />Loved it</button>
    <button type="button" className={pill} aria-pressed={selected === "down"} disabled={disabled} onClick={() => onSelect(selected === "down" ? null : "down")}><Icon name="thumbDown" width="16" height="16" />Not for me</button>
  </div>;
}

/** A: asks about the stop whose estimated time just ended. Ignoring it is fine; the recap catches it later. */
export function CheckinPrompt({ action, tripKey, days, focus, checkins }: { action: string; tripKey: string; days: Day[]; focus: Focus; checkins: CheckinMap }) {
  const fetcher = useFetcher<CheckinResult>();
  const [followUp, setFollowUp] = useState<{ id: string; title: string; status: CardCheckin["status"] } | null>(null);
  const [dismissed, setDismissed] = useState<string | null | undefined>(undefined);
  const storageKey = `kondo:checkin-prompt:${tripKey}`;
  useEffect(() => { setDismissed(readStored(storageKey)); }, [storageKey]);
  const card = checkinPromptCard(days, focus, checkins);
  const error = fetcher.state === "idle" && fetcher.data && !fetcher.data.ok ? fetcher.data.error : null;
  if (dismissed === undefined) return null;
  const submit = (cardId: string, checkin: CardCheckin) => fetcher.submit(checkinForm(cardId, checkin), { method: "post", action });

  if (followUp) {
    const close = () => setFollowUp(null);
    return <div className="mt-3 border-t border-border pt-3" role="group" aria-label={`More about ${followUp.title}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="pt-2.5 wrap-anywhere">{followUp.status === "done" ? "How was it?" : "What happened?"} <span className="text-xs text-muted-foreground">Optional</span></p>
        <button type="button" className={iconButton} aria-label="Skip this question" onClick={close}><Icon name="close" width="16" height="16" /></button>
      </div>
      <div className="mt-1">
        {followUp.status === "done"
          ? <Reactions onSelect={(reaction) => { submit(followUp.id, { status: "done", skipReason: null, reaction }); close(); }} />
          : <ReasonChips onSelect={(skipReason) => { submit(followUp.id, { status: "skipped", skipReason, reaction: null }); close(); }} />}
      </div>
    </div>;
  }

  if (!card || dismissed === card.id) return error ? <p role="alert" className="mt-2 text-sm text-destructive">{error}</p> : null;
  const answer = (status: CardCheckin["status"]) => {
    submit(card.id, { status, skipReason: null, reaction: null });
    setFollowUp({ id: card.id, title: card.title, status });
  };
  return <div className="mt-3 border-t border-border pt-3" role="group" aria-label="Did you go?">
    <div className="flex items-start justify-between gap-2">
      <p className="pt-2.5 wrap-anywhere">Did you go to <span className="font-medium text-foreground">{card.title}</span>?</p>
      <button type="button" className={iconButton} aria-label="Not now" onClick={() => { writeStored(storageKey, card.id); setDismissed(card.id); }}><Icon name="close" width="16" height="16" /></button>
    </div>
    <div className="mt-1 flex flex-wrap gap-2">
      <button type="button" className={pill} onClick={() => answer("done")}><Icon name="check" width="16" height="16" />We went</button>
      <button type="button" className={pill} onClick={() => answer("skipped")}><Icon name="close" width="16" height="16" />Skipped it</button>
    </div>
    {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
  </div>;
}

function companionText(others: CompanionCheckins[string] | undefined) {
  return others?.map(({ name, status }) => `${name.split(/\s+/)[0]} ${status === "done" ? "went" : "skipped"}`).join(" · ");
}

/** An optional private note on why a stop worked or didn't. Hidden until the stop is answered. */
function NoteField({ checkin, onSave }: { checkin: CardCheckin; onSave: (note: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(checkin.note ?? "");
  const saved = checkin.note ?? "";
  const putOff = (checkin.status === "skipped" && checkin.skipReason === "not_interested") || (checkin.status === "done" && checkin.reaction === "down");
  const label = putOff ? "What put you off?" : checkin.status === "done" ? "What made it good or not?" : "Add a note";
  if (!editing) return saved
    ? <div className="flex items-start gap-2 text-[13px] text-secondary-foreground">
      <Icon name="notes" width="14" height="14" className="mt-2.75 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 whitespace-pre-line py-2 wrap-anywhere">{saved}</p>
      <button type="button" className="inline-flex min-h-9 shrink-0 items-center rounded-md px-2 text-xs text-muted-foreground underline underline-offset-2 hover:bg-muted hover:text-foreground" aria-label="Edit note" onClick={() => { setText(saved); setEditing(true); }}>Edit</button>
    </div>
    : <button type="button" className="inline-flex min-h-9 items-center gap-1.5 justify-self-start text-[13px] text-muted-foreground hover:text-foreground"
      onClick={() => { setText(""); setEditing(true); }}><Icon name="plus" width="14" height="14" />{label}</button>;
  const save = () => { onSave(text.trim()); setEditing(false); };
  return <div className="grid gap-2">
    <label className="grid gap-1.5 text-[13px] font-medium text-secondary-foreground">{label}
      <textarea rows={2} maxLength={MAX_CHECKIN_NOTE} autoFocus value={text} onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); save(); } if (event.key === "Escape") setEditing(false); }}
        placeholder={putOff ? "e.g. Packed with tour groups" : "e.g. Worth the climb for the view"}
        className="field-sizing-content min-h-11 w-full rounded-md border border-border bg-surface px-2.5 py-2 text-[14px] font-normal text-foreground focus-visible:border-primary focus-visible:outline-1 focus-visible:outline-primary" />
    </label>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="inline-flex min-h-9 items-center rounded-md bg-primary px-3 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover" onClick={save}>{saved && !text.trim() ? "Remove note" : "Save note"}</button>
      <button type="button" className="inline-flex min-h-9 items-center rounded-md px-2.5 text-[13px] text-secondary-foreground hover:bg-muted" onClick={() => setEditing(false)}>Cancel</button>
      <span className="ml-auto text-xs text-muted-foreground">{text.length > MAX_CHECKIN_NOTE - 40 ? `${MAX_CHECKIN_NOTE - text.length} left · ` : ""}Only you see this</span>
    </div>
  </div>;
}

function RecapRow({ action, card, saved, others, pendingDone, onEngage }: {
  action: string; card: Day["cards"][number]; saved: CardCheckin | undefined; others?: CompanionCheckins[string]; pendingDone: boolean; onEngage: () => void;
}) {
  const fetcher = useFetcher<CheckinResult>();
  const submitted = submittedCheckin(fetcher.state === "idle" ? undefined : fetcher.formData);
  // A save without a note keeps the saved one; show it meanwhile.
  const shown = submitted !== undefined ? submitted && { ...submitted, note: submitted.note ?? saved?.note } : saved ?? (pendingDone ? { status: "done" as const, skipReason: null, reaction: null } : null);
  const error = fetcher.state === "idle" && fetcher.data && !fetcher.data.ok ? fetcher.data.error : null;
  const hint = companionText(others);
  const save = (checkin: CardCheckin | null) => {
    onEngage();
    fetcher.submit(checkin ? checkinForm(card.id, checkin) : { intent: "clear", cardId: card.id }, { method: "post", action });
  };
  return <li className="grid gap-2.5 py-3.5 first:pt-0 last:pb-0">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div className="min-w-0 flex-1 basis-40">
        <p className="wrap-anywhere font-medium">{card.title}</p>
        {hint && <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground wrap-anywhere"><Icon name="users" width="13" height="13" className="shrink-0" />{hint}</p>}
      </div>
      <div className="flex gap-2">
        <button type="button" className={pill} aria-pressed={shown?.status === "done"} aria-label={`Went to ${card.title}`}
          onClick={() => save(shown?.status === "done" ? null : { status: "done", skipReason: null, reaction: null })}><Icon name="check" width="16" height="16" />Went</button>
        <button type="button" className={pill} aria-pressed={shown?.status === "skipped"} aria-label={`Skipped ${card.title}`}
          onClick={() => save(shown?.status === "skipped" ? null : { status: "skipped", skipReason: null, reaction: null })}><Icon name="close" width="16" height="16" />Skipped</button>
      </div>
    </div>
    {shown?.status === "done" && <Reactions selected={shown.reaction} onSelect={(reaction) => save({ ...shown, reaction })} />}
    {shown?.status === "skipped" && <ReasonChips selected={shown.skipReason} onSelect={(skipReason) => save({ ...shown, skipReason })} />}
    {shown && <NoteField key={`${card.id}:${shown.status}`} checkin={shown} onSave={(note) => save({ ...shown, note })} />}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </li>;
}

function UnplannedForm({ action, dayId, onEngage }: { action: string; dayId: string; onEngage: () => void }) {
  const fetcher = useFetcher<CheckinResult>();
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = fetcher.state !== "idle";
  const error = !busy && fetcher.data && !fetcher.data.ok ? fetcher.data.error : null;
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok && input.current) { input.current.value = ""; input.current.focus(); }
  }, [fetcher.state, fetcher.data]);
  if (!open) return <button type="button" className="inline-flex min-h-11 items-center gap-1.5 text-[13px] font-medium text-secondary-foreground hover:text-foreground"
    onClick={() => { onEngage(); setOpen(true); }}><Icon name="plus" width="16" height="16" />Add something you did that wasn't planned</button>;
  return <fetcher.Form method="post" action={action} className="grid gap-2">
    <input type="hidden" name="intent" value="add-unplanned" />
    <input type="hidden" name="dayId" value={dayId} />
    <label className="grid gap-1.5 text-[13px] font-medium text-secondary-foreground">What did you do?
      <div className="flex gap-2">
        <input ref={input} name="title" required maxLength={MAX_UNPLANNED_TITLE} autoFocus disabled={busy} placeholder="e.g. Nishiki Market"
          className="min-h-11 w-full min-w-0 rounded-md border border-border bg-surface px-2.5 text-[14px] font-normal text-foreground focus-visible:border-primary focus-visible:outline-1 focus-visible:outline-primary" />
        <button type="submit" disabled={busy} className="inline-flex min-h-11 shrink-0 items-center rounded-md bg-primary px-3.5 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-[.45]">{busy ? "Adding…" : "Add"}</button>
      </div>
    </label>
    <p className="text-xs text-muted-foreground">It's added to that day's itinerary and marked as done.</p>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </fetcher.Form>;
}

/** One day's stops with "We did everything", per-stop answers, and unplanned additions. Shared by the recap and the trip review. */
export function DayChecklist({ action, day, checkins, companions, onEngage = () => {} }: {
  action: string; day: Day; checkins: CheckinMap; companions: CompanionCheckins; onEngage?: () => void;
}) {
  const allDone = useFetcher<CheckinResult>();
  const stops = day.cards.filter(isCheckable);
  const unanswered = stops.filter((card) => !checkins[card.id]);
  const markingAll = allDone.state !== "idle";
  const allDoneError = allDone.state === "idle" && allDone.data && !allDone.data.ok ? allDone.data.error : null;
  return <div>
    {unanswered.length > 1 && <button type="button" disabled={markingAll} className="mb-4 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3.5 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-[.45]"
      onClick={() => {
        onEngage();
        const form = new FormData();
        form.set("intent", "done-all");
        unanswered.forEach((card) => form.append("cardId", card.id));
        allDone.submit(form, { method: "post", action });
      }}><Icon name="check" width="16" height="16" />We did everything</button>}
    {allDoneError && <p role="alert" className="mb-3 text-sm text-destructive">{allDoneError}</p>}
    <ul className="divide-y divide-border">
      {stops.map((card) => <RecapRow key={card.id} action={action} card={card} saved={checkins[card.id]} others={companions[card.id]}
        pendingDone={markingAll && !checkins[card.id]} onEngage={onEngage} />)}
    </ul>
    <div className="mt-3 border-t border-border pt-2">
      <UnplannedForm action={action} dayId={day.id} onEngage={onEngage} />
    </div>
  </div>;
}

function shiftDate(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** B: an end-of-day checklist for the latest finished day. "We did everything" is one tap; exceptions are untoggled after. */
export function DayRecap({ action, tripKey, days, focus, checkins, companions, reviewPath }: {
  action: string; tripKey: string; days: Day[]; focus: Focus; checkins: CheckinMap; companions: CompanionCheckins; reviewPath: string;
}) {
  const [dismissed, setDismissed] = useState<string | null | undefined>(undefined);
  // Stays open after every stop is answered so exceptions can still be changed.
  const [engaged, setEngaged] = useState<string | null>(null);
  const storageKey = `kondo:day-recap:${tripKey}`;
  useEffect(() => { setDismissed(readStored(storageKey)); }, [storageKey]);
  const recap = recapDay(days, focus);
  if (!recap || dismissed === undefined) return null;
  const { day, stops } = recap;
  const unanswered = stops.filter((card) => !checkins[card.id]);
  if (engaged !== day.id && (!unanswered.length || dismissed === day.id)) return null;
  const close = () => { writeStored(storageKey, day.id); setDismissed(day.id); setEngaged(null); };
  const dayNumber = days.findIndex((column) => column.id === day.id) + 1;
  const heading = day.date === focus.date ? "How was today?" : day.date === shiftDate(focus.date, -1) ? "How was yesterday?" : `How was Day ${dayNumber}?`;
  return <section aria-labelledby="day-recap-heading" className="mb-6 rounded-xl border border-border bg-surface p-4">
    <div className="mb-3 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 id="day-recap-heading" className="text-[16px] font-semibold tracking-[-.01em]">{heading}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">Day {dayNumber} · {day.date} · Mark what you actually did.</p>
      </div>
      <button type="button" className={iconButton} aria-label="Close recap" onClick={close}><Icon name="close" width="16" height="16" /></button>
    </div>
    <DayChecklist action={action} day={day} checkins={checkins} companions={companions} onEngage={() => setEngaged(day.id)} />
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
      <Link to={reviewPath} className="inline-flex min-h-11 items-center text-[13px] text-muted-foreground underline underline-offset-2 hover:text-foreground">Review other days</Link>
      <button type="button" className="inline-flex min-h-11 items-center rounded-md border border-border px-3.5 text-[13px] font-medium text-secondary-foreground hover:bg-muted hover:text-foreground" onClick={close}>
        {unanswered.length ? "Not now" : "Done"}
      </button>
    </div>
  </section>;
}
