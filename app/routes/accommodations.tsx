import { resolveTripId } from "../trip-url.server";
import { env } from "cloudflare:workers";
import { useEffect, useRef, useState } from "react";
import { data, useFetcher, useSearchParams } from "react-router";
import type { Route } from "./+types/accommodations";
import { requireTripOwner } from "../auth.server";
import { getDb } from "../db.server";
import { accommodationAction } from "../accommodations.server";
import { importConfig } from "../booking-import-config.server";
import { getAccommodationsPage } from "../trip-page.server";
import { currencies, MAX_GUEST_ADULTS, MAX_GUEST_ROOMS, money, mostCommonDates, nightlyFromTotal, stayKind, stayNights, totalFromNightly, type StayOption } from "../accommodations";
import type { Accommodation, AccommodationDocument } from "../db/schema";
import { CardLocationPicker } from "../components/card-location";
import { GoogleMapsPlacePicker } from "../components/google-maps-place-picker";
import { TimezoneField } from "../components/timezone-field";
import { googleMapsUrl, type CardLocation, type PlaceSearchResult } from "../card-location";
import { formatFileSize } from "../attachments";
import { Icon } from "../components/icon";
import { convertWallTime, type BookingImport, type BookingImportResponse } from "../booking-import";
import { MAX_ATTACHMENT_SIZE } from "../attachments";

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const { places, trip } = await getAccommodationsPage(context, request, params.tripId);
  const { ai, openAiKey } = importConfig();
  const canImport = Boolean(ai || openAiKey);
  return { places, tripId: trip.code ?? trip.id, guests: { adults: trip.guestAdults, rooms: trip.guestRooms }, canImport };
}
export async function action({ params, request }: Route.ActionArgs) {
  const db = getDb(env.DB);
  const tripId = await resolveTripId(db, params.tripId);
  await requireTripOwner(request, db, tripId);
  try { return await accommodationAction(db, env.ATTACHMENTS, tripId, request); }
  catch { return data({ ok: false as const, error: "Could not save your changes. Please try again." }, { status: 500 }); }
}
export function meta() { return [{ title: "Accommodations · Kondo" }]; }

type Candidate = Accommodation & { document: AccommodationDocument | null };
type Place = Route.ComponentProps["loaderData"]["places"][number];
const input = "w-full min-w-0 min-h-9 py-2 px-2.5 border border-border rounded-md bg-surface text-foreground text-[14px] font-normal leading-[1.45] [outline:none] transition-[border-color] duration-150 [&:hover:not(:disabled)]:border-input focus-visible:border-primary focus-visible:[outline:1px_solid_var(--primary)] focus-visible:outline-offset-0 aria-invalid:border-destructive disabled:opacity-[.5] disabled:cursor-not-allowed [[type='file']]:p-1.5 [[type='file']]:text-muted-foreground [[type='file']]:text-[13px] file:mr-2.5 file:py-0.75 file:px-1.75 file:border-0 file:rounded-[3px] file:bg-muted file:text-foreground file:[font:inherit] file:cursor-pointer";
const button = "inline-flex min-h-8.5 shrink-0 items-center justify-center gap-1.5 py-1.75 px-2.5 border border-transparent rounded-md text-secondary-foreground text-[13px] font-medium leading-normal text-center transition-[background-color,border-color] duration-150 [&:hover:not(:disabled)]:bg-muted [&:hover:not(:disabled)]:text-foreground disabled:opacity-[.45] disabled:cursor-not-allowed";
const primary = "inline-flex min-h-8.5 shrink-0 items-center justify-center gap-1.5 py-1.75 px-2.5 border border-transparent rounded-md text-primary-foreground text-[13px] font-medium leading-normal text-center transition-[background-color,border-color] duration-150 [&:hover:not(:disabled)]:bg-primary-hover [&:hover:not(:disabled)]:text-primary-foreground disabled:opacity-[.45] disabled:cursor-not-allowed bg-primary";
const secondary = "inline-flex min-h-8.5 shrink-0 items-center justify-center gap-1.5 py-1.75 px-2.5 border border-transparent rounded-md text-secondary-foreground text-[13px] font-medium leading-normal text-center transition-[background-color,border-color] duration-150 [&:hover:not(:disabled)]:bg-muted [&:hover:not(:disabled)]:text-foreground disabled:opacity-[.45] disabled:cursor-not-allowed";
const label = "grid min-w-0 gap-1.5 text-secondary-foreground text-[13px] font-medium";
const documentUrl = (tripId: string, doc: AccommodationDocument) => `/trips/${encodeURIComponent(tripId)}/accommodations/${encodeURIComponent(doc.accommodationId)}/documents/${encodeURIComponent(doc.id)}`;
const dateLabel = (date: string) => new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

type Dates = { checkIn: string; checkOut: string };
// A pristine row was pre-filled for convenience; it is dropped on save unless the user touches it.
type OptionDraft = StayOption & { pristine?: boolean; nightly?: string };
const newOption = (dates?: Dates | null, pristine = false): OptionDraft => ({ id: crypto.randomUUID(), checkIn: dates?.checkIn ?? "", checkOut: dates?.checkOut ?? "", totalCost: "", pristine });
const FALLBACK_TIMEZONE = "Asia/Singapore";
function browserTimezone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || FALLBACK_TIMEZONE; } catch { return FALLBACK_TIMEZONE; }
}
const timezoneLabel = (timezone: string) => timezone.split("/").at(-1)!.replaceAll("_", " ");
const IMPORT_ACCEPT = "application/pdf,.pdf,image/png,image/jpeg,image/webp,image/gif";
const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);
const listPhrase = (items: string[]) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/** Sends a confirmation to the import route; the editor decides what to fill in. */
function ConfirmationImport({ tripId, findPlace, disabled, note, onImported }: {
  tripId: string;
  findPlace: boolean;
  disabled: boolean;
  note: string;
  onImported: (booking: BookingImport, file: File | null, source: string) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function read(source: File | string) {
    if (typeof source !== "string" && source.size > MAX_ATTACHMENT_SIZE) { setError("Choose a file of 10 MB or smaller."); return; }
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setPending(true);
    setError(null);
    const body = new FormData();
    if (typeof source === "string") body.set("text", source); else body.set("file", source);
    if (findPlace) body.set("findPlace", "1");
    try {
      const response = await fetch(`/trips/${encodeURIComponent(tripId)}/accommodations/import`, { method: "POST", body, signal: current.signal, headers: { Accept: "application/json" } });
      const result = await response.json() as BookingImportResponse;
      if (current.signal.aborted) return;
      if (!result.ok) { setError(result.error); return; }
      setPasting(false);
      setText("");
      onImported(result.booking, typeof source === "string" ? null : source, typeof source === "string" ? "the pasted text" : source.name);
    } catch {
      if (!current.signal.aborted) setError("Could not read the confirmation. Please try again.");
    } finally {
      if (!current.signal.aborted) setPending(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }
  const busy = disabled || pending;
  return <div className="mb-5 p-3 border border-dashed border-border rounded-md text-[13px]"
    onDragOver={(event) => { if (!busy && event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
    onDrop={(event) => { const file = event.dataTransfer.files[0]; if (!file || busy) return; event.preventDefault(); void read(file); }}>
    <p className="font-medium text-secondary-foreground">Fill in from a booking confirmation</p>
    <p className="mt-1 text-xs text-muted-foreground">Upload or drop the confirmation PDF or a screenshot, or paste the email. You can check everything before saving.</p>
    <div className="mt-2.5 flex flex-wrap gap-1.5">
      <button type="button" disabled={busy} className="inline-flex min-h-8.5 shrink-0 items-center justify-center gap-1.5 py-1.75 px-2.5 border rounded-md text-secondary-foreground text-[13px] font-medium leading-normal text-center transition-[background-color,border-color] duration-150 [&:hover:not(:disabled)]:bg-muted [&:hover:not(:disabled)]:text-foreground disabled:opacity-[.45] disabled:cursor-not-allowed border-border bg-surface" onClick={() => fileInput.current?.click()}>Upload PDF or screenshot</button>
      <button type="button" disabled={busy} className={secondary} aria-expanded={pasting} onClick={() => setPasting(!pasting)}>Paste email text</button>
    </div>
    <input ref={fileInput} type="file" hidden accept={IMPORT_ACCEPT} onChange={(event) => { const file = event.target.files?.[0]; if (file) void read(file); }} />
    {pasting && <div className="mt-2.5 grid gap-2">
      <label className={label}>Confirmation email
        <textarea className={`${input} min-h-28 resize-y`} value={text} maxLength={20000} disabled={busy} placeholder="Paste the email text, or a screenshot"
          onChange={(event) => setText(event.target.value)}
          onPaste={(event) => {
            // A pasted screenshot arrives as a file rather than text.
            const image = Array.from(event.clipboardData.files).find((file) => file.type.startsWith("image/"));
            if (!image) return;
            event.preventDefault();
            void read(image);
          }} />
      </label>
      <div><button type="button" className={primary} disabled={busy || !text.trim()} onClick={() => void read(text)}>Read details</button></div>
    </div>}
    <p role="status" className="mt-2 text-xs text-muted-foreground empty:hidden">{pending ? "Reading the confirmation…" : note}</p>
    {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
  </div>;
}

function CandidateEditor({ tripId, place, candidate, draft, booking = false, defaultDates, canImport, onClose }: {
  tripId: string;
  place: Place;
  candidate?: Candidate;
  canImport: boolean;
  /** A Google place picked from quick add, used to pre-fill a new candidate. */
  draft?: PlaceSearchResult;
  /** Opened from "Mark as booked": show booking details and scroll to them. */
  booking?: boolean;
  defaultDates: Dates | null;
  onClose: () => void;
}) {
  const fetcher = useFetcher<typeof action>();
  const dialog = useRef<HTMLDialogElement>(null);
  const bookingSection = useRef<HTMLElement>(null);
  const submitted = useRef(false);
  const [options, setOptions] = useState<OptionDraft[]>(() => candidate?.dateOptions.length ? candidate.dateOptions : [newOption(defaultDates, true)]);
  const [name, setName] = useState(candidate?.name ?? draft?.name ?? "");
  const [kind, setKind] = useState<"hotel" | "airbnb">(candidate?.kind ?? (draft ? stayKind(draft) : "hotel"));
  const [currency, setCurrency] = useState(candidate?.currency ?? "SGD");
  const [nightlyPrices, setNightlyPrices] = useState(false);
  const [confirmed, setConfirmed] = useState(candidate?.confirmedOptionId ?? (booking && candidate?.dateOptions.length === 1 ? candidate.dateOptions[0].id : ""));
  // Once shown, booking details stay mounted so unconfirming does not discard what was entered.
  const [showBooking, setShowBooking] = useState(Boolean(booking || candidate?.confirmedOptionId || candidate?.bookedVia || candidate?.freeCancellation || candidate?.document));
  const [bookedVia, setBookedVia] = useState(candidate?.bookedVia ?? "");
  const [freeCancellation, setFreeCancellation] = useState(candidate?.freeCancellation ?? false);
  const [cancellationUntil, setCancellationUntil] = useState(candidate?.cancellationUntil ?? "");
  const [timezone, setTimezone] = useState(candidate?.cancellationTimezone ?? "");
  const [editingTimezone, setEditingTimezone] = useState(false);
  const [notes, setNotes] = useState(candidate?.description ?? "");
  const [importNote, setImportNote] = useState("");
  // An imported PDF is also attached as the booking document; it is set once the input exists.
  const [pendingDocument, setPendingDocument] = useState<File | null>(null);
  const documentInput = useRef<HTMLInputElement>(null);
  const [location, setLocation] = useState<CardLocation>(draft
    ? { googlePlaceId: draft.id, googleMapsQuery: `${draft.name} ${draft.address}`.trim().slice(0, 200), googlePlaceName: draft.name }
    : { googlePlaceId: candidate?.googlePlaceId ?? null, googleMapsQuery: candidate?.googleMapsQuery ?? null });
  const busy = fetcher.state !== "idle";
  useEffect(() => {
    dialog.current?.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (booking) bookingSection.current?.scrollIntoView({ block: "start" });
    return () => { document.body.style.overflow = overflow; };
  }, [booking]);
  // People see cancellation deadlines in their own time, so default to the browser's zone (client-only, to match SSR).
  useEffect(() => { setTimezone((current) => current || browserTimezone()); }, []);
  useEffect(() => {
    if (!pendingDocument || !documentInput.current) return;
    const transfer = new DataTransfer();
    transfer.items.add(pendingDocument);
    documentInput.current.files = transfer.files;
  }, [pendingDocument, showBooking]);
  useEffect(() => {
    if (fetcher.state === "idle" && submitted.current) {
      submitted.current = false;
      if (fetcher.data?.ok) onClose();
    }
  }, [fetcher.state, fetcher.data, onClose]);
  function changeOption(id: string, patch: Partial<OptionDraft>) {
    setOptions((current) => current.map((option) => {
      if (option.id !== id) return option;
      const next = { ...option, ...patch, pristine: false };
      if (nightlyPrices) next.totalCost = totalFromNightly(next.nightly ?? "", stayNights(next.checkIn, next.checkOut));
      return next;
    }));
  }
  function switchPriceMode(nightly: boolean) {
    setNightlyPrices(nightly);
    setOptions((current) => current.map((option) => ({ ...option, nightly: nightly ? nightlyFromTotal(option.totalCost, stayNights(option.checkIn, option.checkOut)) : undefined })));
  }
  function confirmOption(id: string) {
    setConfirmed(id);
    setShowBooking(true);
    setOptions((current) => current.map((option) => option.id === id ? { ...option, pristine: false } : option));
  }
  /** Fill the form from a read confirmation without overwriting a name or location the user already set. */
  function applyImport(found: BookingImport, file: File | null, source: string) {
    const filled: string[] = [];
    const warnings: string[] = [];
    if (found.name && !name.trim()) { setName(found.name); filled.push("name"); }
    if (found.kind && !candidate) setKind(found.kind);
    if (found.place && !location.googlePlaceId) {
      setLocation({ googlePlaceId: found.place.id, googleMapsQuery: `${found.place.name} ${found.place.address}`.trim().slice(0, 200), googlePlaceName: found.place.name });
      filled.push("location");
    }
    if (found.checkIn && found.checkOut) {
      const match = options.find((option) => !option.pristine && option.checkIn === found.checkIn && option.checkOut === found.checkOut);
      const totalCost = found.totalCost || match?.totalCost || "";
      const row: OptionDraft = { id: match?.id ?? crypto.randomUUID(), checkIn: found.checkIn, checkOut: found.checkOut, totalCost, pristine: false,
        nightly: nightlyPrices ? nightlyFromTotal(totalCost, stayNights(found.checkIn, found.checkOut)) : undefined };
      setOptions((current) => match ? current.map((option) => option.id === row.id ? row : option) : [...current.filter((option) => !option.pristine), row]);
      setConfirmed(row.id);
      filled.push(found.totalCost ? "dates and price" : "dates");
      if (found.totalCost && found.currency !== currency) {
        setCurrency(found.currency);
        if (options.some((option) => !option.pristine && option.id !== row.id && option.totalCost)) warnings.push(`Currency changed to ${found.currency}; check the other date options' prices.`);
      }
    }
    if (found.unsupportedCurrency) warnings.push(`The price is in ${found.unsupportedCurrency}, which isn't supported yet, so enter it in another currency.`);
    if (found.bookedVia) { setBookedVia(found.bookedVia); filled.push("booking platform"); }
    if (found.freeCancellation) {
      // Show the deadline in the user's own time zone, converting from the one stated on the booking.
      const target = timezone || browserTimezone();
      const converted = found.cancellationTimezone && found.cancellationTimezone !== target ? convertWallTime(found.cancellationUntil, found.cancellationTimezone, target) : found.cancellationUntil;
      setFreeCancellation(true);
      setCancellationUntil(converted ?? found.cancellationUntil);
      setTimezone(converted ? target : found.cancellationTimezone);
      filled.push("cancellation deadline");
    }
    const extra = [found.confirmationNumber && `Confirmation: ${found.confirmationNumber}`, found.notes].filter((line) => line && !notes.includes(line));
    if (extra.length) { setNotes((current) => [current.trim(), ...extra].filter(Boolean).join("\n\n").slice(0, 10000)); filled.push("notes"); }
    const attach = Boolean(file && isPdf(file));
    if (attach) setPendingDocument(file);
    const attached = attach ? ` It will be saved as the booking PDF${candidate?.document ? ", replacing the current one" : ""}.` : "";
    setShowBooking(true);
    setImportNote([filled.length ? `Filled in ${listPhrase(filled)} from ${source}. Check them before saving.${attached}` : `Couldn't find booking details in ${source}.`, ...warnings].join(" "));
  }
  const savedOptions: StayOption[] = options.filter((option) => !option.pristine).map(({ id, checkIn, checkOut, totalCost }) => ({ id, checkIn, checkOut, totalCost }));
  return <dialog ref={dialog} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }} aria-labelledby="accommodation-heading" className="w-full max-h-[calc(100dvh-32px)] overflow-y-auto p-5 border border-border rounded-[10px] bg-surface text-foreground text-[14px] shadow-[0_8px_36px_rgb(0_0_0/12%)] [dialog]:fixed [dialog]:inset-0 [dialog]:w-[calc(100%-32px)] [dialog]:m-auto backdrop:[background:rgb(0_0_0/25%)] max-w-2xl">
    <div className="flex [align-items:start] justify-between gap-3 mb-5 [&_h2]:pt-1 [&_h2]:text-[16px] [&_h2]:font-[550] [&_h2]:tracking-[-.02em] [&_p]:mb-0.5 [&_p]:text-muted-foreground [&_p]:text-[12px]">
      <div><p>{place.name}</p><h2 id="accommodation-heading">{candidate ? "Accommodation details" : "Add accommodation"}</h2></div>
      <button type="button" aria-label="Close accommodation" disabled={busy} className="grid w-8 h-8 place-items-center rounded-md text-muted-foreground [&:hover]:bg-muted [&:hover]:text-foreground text-[21px] leading-none" onClick={onClose}>×</button>
    </div>
    {canImport && <ConfirmationImport tripId={tripId} findPlace={!location.googlePlaceId} disabled={busy} note={importNote} onImported={applyImport} />}
    <fetcher.Form method="post" encType="multipart/form-data" className="grid min-w-0 gap-4.5" onSubmit={() => { submitted.current = true; }}>
      <input type="hidden" name="intent" value={candidate ? "save-candidate" : "add-candidate"} />
      <input type="hidden" name="placeId" value={place.id} />
      <input type="hidden" name="accommodationId" value={candidate?.id ?? ""} />
      <input type="hidden" name="dateOptions" value={JSON.stringify(savedOptions)} />
      <input type="hidden" name="confirmedOptionId" value={confirmed} />
      <fieldset disabled={busy} className="grid min-w-0 gap-4.5">
        <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
          <label className={label}>Accommodation name<input autoFocus={!draft && !booking} className={input} name="name" required maxLength={200} value={name} onChange={(event) => setName(event.target.value)} placeholder="Hotel or Airbnb name" /></label>
          <label className={label}>Type<select className={input} name="kind" value={kind} onChange={(event) => setKind(event.target.value as "hotel" | "airbnb")}><option value="hotel">Hotel</option><option value="airbnb">Airbnb</option></select></label>
        </div>
        <CardLocationPicker tripId={tripId} location={location} onChange={setLocation} disabled={busy} onPlaceSelected={(picked) => {
          if (!name.trim()) setName(picked.name);
          if (!candidate) setKind(stayKind(picked));
        }} />
        <section className="grid min-w-0 gap-3 pt-4.5 border-t border-t-border [&_>_legend]:float-left [&_>_legend]:w-full [&_>_legend]:mb-0 [&_>_legend_+_*]:clear-both" aria-label="Date and price options">
          <div className="flex flex-wrap items-end justify-between gap-3"><div><h3 className="text-secondary-foreground text-[13px] font-medium">Dates & prices</h3><p className="mt-1.5 text-muted-foreground text-[13px] leading-[1.6]">Include taxes and fees.</p></div>
            <div className="flex gap-2">
              <label className="grid min-w-0 gap-1.5 text-secondary-foreground text-[13px] font-medium w-32">Enter price as<select className={input} value={nightlyPrices ? "night" : "total"} onChange={(event) => switchPriceMode(event.target.value === "night")}><option value="total">Total</option><option value="night">Per night</option></select></label>
              <label className="grid min-w-0 gap-1.5 text-secondary-foreground text-[13px] font-medium w-24">Currency<select name="currency" className={input} value={currency} onChange={(event) => setCurrency(event.target.value)}>{currencies.map((code) => <option key={code}>{code}</option>)}</select></label>
            </div>
          </div>
          {!options.length && <p className="py-2 text-xs text-muted-foreground">Add a date option when you have a quote.</p>}
          {options.map((option, index) => {
            const nights = stayNights(option.checkIn, option.checkOut);
            const priced = nights && option.totalCost !== "" && Number.isFinite(Number(option.totalCost));
            return <fieldset key={option.id} className="min-w-0 p-[12px_0] border-t border-t-border [&_legend]:pr-2 [&_legend]:text-secondary-foreground [&_legend]:text-[13px] [&_legend]:font-medium">
              <legend>Option {index + 1}{confirmed === option.id ? " · Confirmed stay" : ""}</legend>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className={label}>Check-in<input className={input} type="date" required={!option.pristine} value={option.checkIn} onChange={(event) => changeOption(option.id, { checkIn: event.target.value })} /></label>
                <label className={label}>Check-out<input className={input} type="date" required={!option.pristine} min={option.checkIn || undefined} value={option.checkOut} onChange={(event) => changeOption(option.id, { checkOut: event.target.value })} /></label>
                {nightlyPrices
                  ? <label className={label}>Price per night<input autoFocus={Boolean(draft) && index === 0} className={input} type="number" required={!option.pristine} min="0" max="999999999.99" step="0.01" value={option.nightly ?? ""} onChange={(event) => changeOption(option.id, { nightly: event.target.value })} /></label>
                  : <label className={label}>Total cost<input autoFocus={Boolean(draft) && index === 0} className={input} type="number" required={!option.pristine} min="0" max="999999999.99" step="0.01" value={option.totalCost} onChange={(event) => changeOption(option.id, { totalCost: event.target.value })} /></label>}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm" aria-live="polite">{priced
                  ? `${nights} ${nights === 1 ? "night" : "nights"} · ${nightlyPrices ? `${money(Number(option.totalCost), currency)} total` : `${money(Number(option.totalCost) / nights, currency)} / night`}`
                  : "Choose dates and a price to compare."}</p>
                <div className="flex gap-1">
                  <button className={button} type="button" disabled={options.length >= 50} aria-label={`Duplicate option ${index + 1}`} onClick={() => setOptions((current) => current.flatMap((item) => item.id === option.id ? [item, newOption(item)] : [item]))}>Duplicate</button>
                  <button className="inline-flex min-h-8.5 shrink-0 items-center justify-center gap-1.5 py-1.75 border border-transparent rounded-md text-[13px] font-medium leading-normal text-center transition-[background-color,border-color] duration-150 disabled:opacity-[.45] disabled:cursor-not-allowed px-2 text-destructive hover:bg-destructive-soft" type="button" aria-label={`Remove option ${index + 1}`} onClick={() => { setOptions((current) => current.filter((item) => item.id !== option.id)); if (confirmed === option.id) setConfirmed(""); }}>Remove</button>
                </div>
              </div>
              <label className="flex items-center gap-2 text-secondary-foreground text-[13px] font-normal [&_input]:accent-primary mt-2"><input type="radio" name="confirmSelection" checked={confirmed === option.id} onChange={() => confirmOption(option.id)} />Confirm this stay</label>
            </fieldset>;
          })}
          <div className="flex flex-wrap gap-2"><button className={secondary} type="button" disabled={options.length >= 50} onClick={() => setOptions((current) => [...current, newOption()])}>+ Add date option</button>
            {confirmed && <button className={secondary} type="button" onClick={() => setConfirmed("")}>Mark as unconfirmed</button>}</div>
        </section>
        {showBooking && <section ref={bookingSection} className="grid min-w-0 gap-3 pt-4.5 border-t border-t-border scroll-mt-4 [&_>_legend]:float-left [&_>_legend]:w-full [&_>_legend]:mb-0 [&_>_legend_+_*]:clear-both" aria-label="Booking details">
          <div><h3 className="text-secondary-foreground text-[13px] font-medium">Booking details</h3><p className="mt-1.5 text-muted-foreground text-[13px] leading-[1.6]">{confirmed ? "Your selected dates will be marked confirmed when you save." : "Choose the dates you booked above to mark this stay as confirmed."}</p></div>
          <label className={label}>Booked via<input className={input} name="bookedVia" maxLength={200} value={bookedVia} onChange={(event) => setBookedVia(event.target.value)} placeholder="e.g. Booking.com, Airbnb, hotel website" /></label>
          <label className="flex items-center gap-2 text-secondary-foreground text-[13px] font-normal [&_input]:accent-primary"><input type="checkbox" name="freeCancellation" checked={freeCancellation} onChange={(event) => setFreeCancellation(event.target.checked)} />Free cancellation</label>
          {freeCancellation && <div className="grid gap-3 sm:grid-cols-2">
            <label className={label}>Free cancellation until{timezone ? ` (${timezoneLabel(timezone)} time)` : ""}<input className={input} type="datetime-local" name="cancellationUntil" required value={cancellationUntil} onChange={(event) => setCancellationUntil(event.target.value)} /></label>
            {editingTimezone
              ? <TimezoneField label="Cancellation time zone" name="cancellationTimezone" timezone={timezone} onChange={setTimezone} placeholder="e.g. Asia/Tokyo" />
              : <div className="flex items-end gap-1 text-xs text-muted-foreground">
                <input type="hidden" name="cancellationTimezone" value={timezone} />
                <span className="pb-2.5">{timezone}</span>
                <button type="button" className={button} onClick={() => setEditingTimezone(true)}>Change</button>
              </div>}
          </div>}
          {candidate?.document && <div className="p-[12px_0] border-b border-b-border text-xs">
            <a className="font-semibold text-primary hover:underline" href={documentUrl(tripId, candidate.document)} target="_blank" rel="noreferrer">{candidate.document.filename}</a><span className="ml-2 text-muted-foreground">{formatFileSize(candidate.document.size)}</span>
            <a className="ml-3 text-primary hover:underline" href={`${documentUrl(tripId, candidate.document)}?download`} download>Download PDF</a>
            <label className="mt-2 flex items-center gap-2"><input type="checkbox" name="removeDocument" />Remove booking PDF</label>
          </div>}
          <label className={label}>{candidate?.document ? "Replace booking PDF" : "Booking confirmation PDF"}<input className="w-full min-w-0 min-h-9 py-2 px-2.5 border border-border rounded-md bg-surface text-foreground text-[14px] font-normal leading-[1.45] [outline:none] transition-[border-color] duration-150 [&:hover:not(:disabled)]:border-input focus-visible:border-primary focus-visible:[outline:1px_solid_var(--primary)] focus-visible:outline-offset-0 aria-invalid:border-destructive disabled:opacity-[.5] disabled:cursor-not-allowed [[type='file']]:p-1.5 [[type='file']]:text-muted-foreground [[type='file']]:text-[13px] file:py-0.75 file:px-1.75 file:border-0 file:rounded-[3px] file:bg-muted file:text-foreground file:mr-3 file:cursor-pointer file:font-semibold" ref={documentInput} type="file" name="document" accept="application/pdf,.pdf" /><span className="text-xs font-normal text-muted-foreground">One PDF, up to 10 MB. Uploaded when you save.</span></label>
        </section>}
        <section className="grid min-w-0 gap-3 pt-4.5 border-t border-t-border" aria-label="Notes">
          <label className={label}>Notes<textarea className="w-full min-w-0 py-2 px-2.5 border border-border rounded-md bg-surface text-foreground text-[14px] font-normal leading-[1.45] [outline:none] transition-[border-color] duration-150 [&:hover:not(:disabled)]:border-input focus-visible:border-primary focus-visible:[outline:1px_solid_var(--primary)] focus-visible:outline-offset-0 aria-invalid:border-destructive disabled:opacity-[.5] disabled:cursor-not-allowed [[type='file']]:p-1.5 [[type='file']]:text-muted-foreground [[type='file']]:text-[13px] file:mr-2.5 file:py-0.75 file:px-1.75 file:border-0 file:rounded-[3px] file:bg-muted file:text-foreground file:[font:inherit] file:cursor-pointer min-h-28 resize-y" name="description" maxLength={10000} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Room type, why it's on the list, who made the booking, confirmation number…" /></label>
        </section>
      </fieldset>
      {fetcher.data?.error && <p role="alert" className="text-sm font-medium text-destructive">{fetcher.data.error}</p>}
      <div className="flex flex-wrap [justify-content:end] gap-1.5 pt-4 border-t border-t-border">
        {candidate && <button type="button" disabled={busy} className="inline-flex min-h-8.5 shrink-0 items-center justify-center gap-1.5 py-1.75 px-2.5 border border-transparent rounded-md text-[13px] font-medium leading-normal text-center transition-[background-color,border-color] duration-150 disabled:opacity-[.45] disabled:cursor-not-allowed mr-auto text-destructive hover:bg-destructive-soft" onClick={() => {
          if (!window.confirm(`Delete “${candidate.name}” and its booking PDF? This cannot be undone.`)) return;
          submitted.current = true;
          fetcher.submit({ intent: "delete-candidate", placeId: place.id, accommodationId: candidate.id }, { method: "post" });
        }}>Delete accommodation</button>}
        <button className={secondary} type="button" onClick={onClose} disabled={busy}>Cancel</button>
        <button className={primary} type="submit" disabled={busy}>{busy ? "Saving…" : "Save accommodation"}</button>
      </div>
    </fetcher.Form>
  </dialog>;
}

function PlaceSection({ place, tripId, onEdit, onAdd }: { place: Place; tripId: string; onEdit: (candidate: Candidate, booking?: boolean) => void; onAdd: (draft?: PlaceSearchResult) => void }) {
  const fetcher = useFetcher<typeof action>();
  const [renaming, setRenaming] = useState(false);
  const submitted = useRef(false);
  useEffect(() => { if (fetcher.state === "idle" && submitted.current) { submitted.current = false; if (fetcher.data?.ok) setRenaming(false); } }, [fetcher.state, fetcher.data]);
  return <section aria-label={`Accommodations in ${place.name}`} className="min-w-0 pt-5.5 border-t border-t-border">
    <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
      <div><h3 className="text-[16px] font-medium tracking-[-.02em]">{place.name}</h3><p className="mt-1.5 text-muted-foreground text-[13px] leading-[1.6]">{place.candidates.length} {place.candidates.length === 1 ? "candidate" : "candidates"} · {place.candidates.filter((candidate) => candidate.confirmedOptionId).length} confirmed</p></div>
      <div className="flex flex-wrap gap-1"><button type="button" className={secondary} onClick={() => setRenaming(!renaming)}>Edit place</button></div>
    </div>
    <div className="mb-5 max-w-xl [&>fieldset]:pt-0 [&>fieldset]:border-t-0">
      <GoogleMapsPlacePicker tripId={tripId} label="Add a stay" value={null} disabled={false} onChange={(picked) => { if (picked) onAdd(picked); }} />
      <button type="button" className={`${button} -ml-2.5 mt-1`} onClick={() => onAdd()}><Icon name="plus" width="14" height="14" />Not on Google Maps? Add it manually</button>
    </div>
    {renaming && <fetcher.Form method="post" className="mb-5 flex max-w-2xl flex-wrap items-end gap-2" onSubmit={() => { submitted.current = true; }}>
      <input type="hidden" name="intent" value="rename-place" /><input type="hidden" name="placeId" value={place.id} />
      <label className="grid min-w-0 gap-1.5 text-secondary-foreground text-[13px] font-medium flex-1">City / area / region<input className={input} name="name" defaultValue={place.name} required maxLength={200} /></label>
      <button className={primary} disabled={fetcher.state !== "idle"}>Save place</button>
      <button className="inline-flex min-h-8.5 shrink-0 items-center justify-center gap-1.5 py-1.75 px-2.5 border border-transparent rounded-md text-[13px] font-medium leading-normal text-center transition-[background-color,border-color] duration-150 [&:hover:not(:disabled)]:bg-muted disabled:opacity-[.45] disabled:cursor-not-allowed text-destructive" type="button" disabled={fetcher.state !== "idle"} onClick={() => { if (window.confirm(`Delete “${place.name}”, all its accommodations and booking PDFs? This cannot be undone.`)) fetcher.submit({ intent: "delete-place", placeId: place.id }, { method: "post" }); }}>Delete place</button>
    </fetcher.Form>}
    {fetcher.data?.error && <p role="alert" className="mb-3 text-sm text-destructive">{fetcher.data.error}</p>}
    {!place.candidates.length && <p className="p-[18px_0] text-muted-foreground text-[13px]">Start a shortlist of hotels and Airbnbs for {place.name}.</p>}
    <div className="grid items-start gap-4 lg:grid-cols-2 xl:grid-cols-3">
      {place.candidates.map((candidate) => <article key={candidate.id} className="min-w-0 p-4 border border-border rounded-[7px] bg-surface shadow-(--shadow)">
        <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-1.5 text-muted-foreground text-[12px] font-normal"><Icon name="bed" width="13" height="13" />{candidate.kind === "hotel" ? "Hotel" : "Airbnb"}</span><span className="flex items-center gap-1.25 text-muted-foreground text-[12px] data-[confirmed='true']:text-foreground" data-confirmed={Boolean(candidate.confirmedOptionId)}>{candidate.confirmedOptionId && <span aria-hidden="true">✓</span>}{candidate.confirmedOptionId ? "Confirmed" : "Shortlisted"}</span></div>
        <button type="button" className="block max-w-full mt-2.25 text-[15px] font-medium text-left wrap-anywhere [&:hover]:underline [&:hover]:underline-offset-[3px]" onClick={() => onEdit(candidate)}>{candidate.name}</button>
        {candidate.googlePlaceId && <a className="mt-2 block text-xs wrap-break-word text-muted-foreground hover:text-foreground hover:underline" href={googleMapsUrl(candidate.googlePlaceId, candidate.googleMapsQuery ?? candidate.name)} target="_blank" rel="noreferrer">{candidate.googleMapsQuery || "View address on Google Maps"} ↗</a>}
        <ul className="mt-4">
          {candidate.dateOptions.map((option) => <li key={option.id} className="py-3 border-t border-t-border text-[13px] data-[confirmed='true']:border-t-input" data-confirmed={option.id === candidate.confirmedOptionId}>
            {option.id === candidate.confirmedOptionId && <p className="mb-2 text-[12px] text-secondary-foreground">Confirmed dates</p>}
            <p>{dateLabel(option.checkIn)} → {dateLabel(option.checkOut)}</p><p className="mt-2 font-medium">{money(Number(option.totalCost), candidate.currency)} total</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{stayNights(option.checkIn, option.checkOut)} nights · {money(Number(option.totalCost) / stayNights(option.checkIn, option.checkOut), candidate.currency)} / night</p>
          </li>)}
        </ul>
        {!candidate.dateOptions.length && <p className="mt-3 text-xs text-muted-foreground">No date options yet</p>}
        {candidate.bookedVia && <p className="mt-3 text-xs text-secondary-foreground">Booked via {candidate.bookedVia}</p>}
        {candidate.freeCancellation ? <p className="mt-2 text-xs text-secondary-foreground">Free cancellation until {candidate.cancellationUntil.replace("T", " at ")} ({candidate.cancellationTimezone})</p> : candidate.confirmedOptionId && <p className="mt-2 text-xs text-muted-foreground">Free cancellation not indicated</p>}
        {candidate.description && <p className="mt-3 line-clamp-3 text-xs leading-relaxed whitespace-pre-wrap wrap-break-word text-muted-foreground">{candidate.description}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2 mt-3.5 pt-2.5 border-t border-t-border">
          {candidate.document && <a className="min-w-0 text-xs wrap-break-word text-secondary-foreground hover:underline" href={documentUrl(tripId, candidate.document)} target="_blank" rel="noreferrer">PDF · {candidate.document.filename}</a>}
          <div className="ml-auto flex flex-wrap gap-1">
            {!candidate.confirmedOptionId && <button type="button" className={button} onClick={() => onEdit(candidate, true)}>Mark as booked</button>}
            <button type="button" className={button} onClick={() => onEdit(candidate)}>Edit details<Icon name="arrow" width="13" height="13" /></button>
          </div>
        </div>
      </article>)}
    </div>
  </section>;
}

function GuestSettings({ guests }: { guests: { adults: number; rooms: number } }) {
  const fetcher = useFetcher<typeof action>();
  // Show the submitted values while saving, then whatever the server kept.
  const pending = fetcher.formData;
  const adults = pending ? Number(pending.get("guestAdults")) : guests.adults;
  const rooms = pending ? Number(pending.get("guestRooms")) : guests.rooms;
  const save = (next: { adults: number; rooms: number }) => fetcher.submit(
    { intent: "update-guests", guestAdults: String(next.adults), guestRooms: String(next.rooms) }, { method: "post" });
  return <fieldset className="mb-6 flex flex-wrap items-end gap-3">
    <legend className="mb-2 text-secondary-foreground text-[13px] font-medium">Searching stays for</legend>
    <label className={`${label} w-28`}>Adults
      <select className={input} value={adults} onChange={(event) => save({ adults: Number(event.target.value), rooms: Math.min(rooms, Number(event.target.value)) })}>
        {Array.from({ length: MAX_GUEST_ADULTS }, (_, index) => index + 1).map((count) => <option key={count} value={count}>{count}</option>)}
      </select>
    </label>
    <label className={`${label} w-28`}>Rooms
      <select className={input} value={rooms} onChange={(event) => save({ adults, rooms: Number(event.target.value) })}>
        {Array.from({ length: MAX_GUEST_ROOMS }, (_, index) => index + 1).map((count) => <option key={count} value={count} disabled={count > adults}>{count}</option>)}
      </select>
    </label>
    <p className="pb-2 text-xs text-muted-foreground" role="status">{fetcher.state !== "idle" ? "Saving…" : fetcher.data?.ok ? "Saved." : ""}</p>
    {fetcher.state === "idle" && fetcher.data?.error && <p role="alert" className="w-full text-sm text-destructive">{fetcher.data.error}</p>}
  </fieldset>;
}

export default function Accommodations({ loaderData: { places, tripId, guests, canImport } }: Route.ComponentProps) {
  const fetcher = useFetcher<typeof action>();
  const form = useRef<HTMLFormElement>(null);
  const submitted = useRef(false);
  const [editor, setEditor] = useState<{ place: Place; candidate?: Candidate; draft?: PlaceSearchResult; booking?: boolean } | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const editId = searchParams.get("edit");
  const linkedPlace = places.find((place) => place.candidates.some((candidate) => candidate.id === editId));
  const activeEditor = editor ?? (linkedPlace ? { place: linkedPlace, candidate: linkedPlace.candidates.find((candidate) => candidate.id === editId) } : null);
  function closeEditor() {
    setEditor(null);
    if (searchParams.has("edit")) {
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        next.delete("edit");
        return next;
      }, { replace: true, preventScrollReset: true });
    }
  }
  useEffect(() => { if (fetcher.state === "idle" && submitted.current) { submitted.current = false; if (fetcher.data?.ok) form.current?.reset(); } }, [fetcher.state, fetcher.data]);
  return <>
    <div className="mb-5"><h2 className="text-[16px] font-medium tracking-[-.02em]">A place to stay</h2><p className="mt-1.5 text-muted-foreground text-[13px] leading-[1.6]">Shortlist stays, compare dates and prices, and keep your bookings together.</p></div>
    <GuestSettings guests={guests} />
    <fetcher.Form ref={form} method="post" className="mb-7 flex max-w-xl flex-wrap items-end gap-2" onSubmit={() => { submitted.current = true; }}>
      <input type="hidden" name="intent" value="add-place" />
      <label className="grid gap-1.5 text-secondary-foreground text-[13px] font-medium min-w-48 flex-1">City / area / region<input className={input} name="name" required maxLength={200} placeholder="e.g. Tokyo, Lake District, Tuscany" /></label>
      <button type="submit" className={primary} disabled={fetcher.state !== "idle"}>{fetcher.state === "idle" ? "Add place" : "Adding…"}</button>
      {fetcher.data?.error && <p role="alert" className="w-full text-sm text-destructive">{fetcher.data.error}</p>}
    </fetcher.Form>
    {!places.length && <div className="p-[18px_0] text-muted-foreground text-[13px]"><h3 className="text-[14px] font-medium text-secondary-foreground">Where would you like to stay?</h3><p className="mt-2">Add your first city, area, or region to start comparing accommodations.</p></div>}
    <div className="grid gap-6">{places.map((place) => <PlaceSection key={place.id} place={place} tripId={tripId}
      onEdit={(candidate, booking) => setEditor({ place, candidate, booking })} onAdd={(draft) => setEditor({ place, draft })} />)}</div>
    {activeEditor && <CandidateEditor key={activeEditor.candidate?.id ?? activeEditor.place.id} tripId={tripId} place={activeEditor.place}
      candidate={activeEditor.candidate} draft={"draft" in activeEditor ? activeEditor.draft : undefined} booking={"booking" in activeEditor ? activeEditor.booking : false}
      canImport={canImport} defaultDates={mostCommonDates(activeEditor.place.candidates.flatMap((candidate) => candidate.dateOptions))} onClose={closeEditor} />}
  </>;
}
