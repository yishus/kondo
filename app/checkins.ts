import type { Card } from "./db/schema";

export const skipReasons = { time: "Ran out of time", weather: "Weather", closed: "Closed", not_interested: "Not feeling it" } as const;
export type SkipReason = keyof typeof skipReasons;
/** `note` is private to its author. Omitted on a save, it keeps the saved note. */
export type CardCheckin = { status: "done" | "skipped"; skipReason: SkipReason | null; reaction: "up" | "down" | null; note?: string };
export type CheckinMap = Record<string, CardCheckin>;
/** Co-owners' answers, shown as hints only. Each traveler records their own check-in. */
export type CompanionCheckins = Record<string, { name: string; status: CardCheckin["status"] }[]>;

export const MAX_UNPLANNED_TITLE = 300;
export const MAX_CHECKIN_NOTE = 280;
/** City headers and transport legs are not things a traveler "did". */
export const isCheckable = (card: Pick<Card, "type">) => card.type === "location" || card.type === "hike" || card.type === "event";

type Day = { id: string; date: string | null; cards: Pick<Card, "id" | "type" | "title">[] };
type Focus = { dayId: string | null; date: string; time: string; endedCardIds: string[] };

/** A: the most recently ended stop today, while it is still unanswered. Today's recap replaces it once the day is over. */
export function checkinPromptCard(days: Day[], focus: Focus, checkins: CheckinMap) {
  if (focus.dayId && recapDay(days, focus)?.day.id === focus.dayId) return null;
  const ended = new Set(focus.endedCardIds);
  const latest = days.find((day) => day.id === focus.dayId)?.cards.filter((card) => isCheckable(card) && ended.has(card.id)).at(-1);
  return latest && !checkins[latest.id] ? latest : null;
}

/**
 * B: the latest finished trip day: any earlier day, or today once it is evening
 * or every stop's estimated time has passed. Older days are left for later.
 */
export function recapDay(days: Day[], focus: Focus) {
  const ended = new Set(focus.endedCardIds);
  const finished = days.filter((day) => {
    if (!day.date || day.date > focus.date) return false;
    if (day.date < focus.date) return true;
    const stops = day.cards.filter(isCheckable);
    return focus.time >= "18:00" || (day.id === focus.dayId && stops.length > 0 && stops.every((card) => ended.has(card.id)));
  });
  const day = finished.at(-1);
  const stops = day?.cards.filter(isCheckable) ?? [];
  return day && stops.length ? { day, stops } : null;
}

type CheckinIntent =
  | { intent: "set"; cardId: string; checkin: CardCheckin }
  | { intent: "clear"; cardId: string }
  | { intent: "done-all"; cardIds: string[] }
  | { intent: "add-unplanned"; dayId: string; title: string };

export function readCheckinForm(form: FormData): { ok: true; value: CheckinIntent } | { ok: false; error: string } {
  const text = (key: string) => { const value = form.get(key); return typeof value === "string" ? value.trim() : ""; };
  const intent = text("intent");
  const cardId = text("cardId");
  if (intent === "set" || intent === "clear") {
    if (!cardId) return { ok: false, error: "Choose a stop." };
    if (intent === "clear") return { ok: true, value: { intent, cardId } };
    const status = text("status");
    const skipReason = text("skipReason") || null;
    const reaction = text("reaction") || null;
    if (status !== "done" && status !== "skipped") return { ok: false, error: "Choose whether you went." };
    if (skipReason !== null && (status !== "skipped" || !Object.hasOwn(skipReasons, skipReason))) return { ok: false, error: "Choose a reason from the list." };
    if (reaction !== null && (status !== "done" || (reaction !== "up" && reaction !== "down"))) return { ok: false, error: "Choose a reaction from the list." };
    const note = form.has("note") ? text("note") : undefined;
    if (note !== undefined && note.length > MAX_CHECKIN_NOTE) return { ok: false, error: `Keep notes under ${MAX_CHECKIN_NOTE} characters.` };
    return { ok: true, value: { intent, cardId, checkin: { status, skipReason: skipReason as SkipReason | null, reaction: reaction as CardCheckin["reaction"], ...(note !== undefined ? { note } : {}) } } };
  }
  if (intent === "done-all") {
    const cardIds = [...new Set(form.getAll("cardId").filter((value): value is string => typeof value === "string" && !!value))];
    if (!cardIds.length || cardIds.length > 100) return { ok: false, error: "Choose the stops you did." };
    return { ok: true, value: { intent, cardIds } };
  }
  if (intent === "add-unplanned") {
    const dayId = text("dayId");
    const title = text("title");
    if (!dayId) return { ok: false, error: "Choose a day." };
    if (!title || title.length > MAX_UNPLANNED_TITLE) return { ok: false, error: `Enter a name of up to ${MAX_UNPLANNED_TITLE} characters.` };
    return { ok: true, value: { intent, dayId, title } };
  }
  return { ok: false, error: "Unknown action." };
}
