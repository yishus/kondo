import { env } from "cloudflare:workers";
import type { Route } from "./+types/accommodation-import";
import { resolveTripId } from "../trip-url.server";
import { requireTripOwner } from "../auth.server";
import { getDb } from "../db.server";
import { MAX_ATTACHMENT_SIZE } from "../attachments";
import { BookingImportError, IMPORT_IMAGE_TYPES, MAX_IMPORT_TEXT, readBookingConfirmation, type ImportSource } from "../booking-import.server";
import { importConfig } from "../booking-import-config.server";
import type { BookingImportResponse } from "../booking-import";
import { searchPlaces } from "../place-search.server";

const reply = (body: BookingImportResponse, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (error: string, status = 400) => reply({ ok: false, error }, status);

/** Read a booking confirmation (PDF, screenshot or pasted text) into accommodation form values. Nothing is saved here. */
export async function action({ params, request }: Route.ActionArgs) {
  const db = getDb(env.DB);
  const tripId = await resolveTripId(db, params.tripId);
  await requireTripOwner(request, db, tripId);
  const { ai, gatewayId, openAiKey, pdfTextExtraction } = importConfig();
  if (!ai && !openAiKey) return fail("Reading confirmations is not configured. Add the AI binding or OPENAI_API_KEY to the server to enable it.", 503);
  if (Number(request.headers.get("Content-Length")) > MAX_ATTACHMENT_SIZE + 1024 * 1024) return fail("Choose a file of 10 MB or smaller.", 413);
  let form: FormData;
  try { form = await request.formData(); } catch { return fail("The confirmation could not be read. Please try again."); }

  const file = form.get("file");
  const text = form.get("text");
  let source: ImportSource;
  if (file instanceof File && file.size) {
    if (file.size > MAX_ATTACHMENT_SIZE) return fail("Choose a file of 10 MB or smaller.", 413);
    const data = await file.arrayBuffer();
    const head = new TextDecoder().decode(data.slice(0, 5));
    if (head === "%PDF-") source = { type: "pdf", filename: file.name.split(/[\\/]/).at(-1)?.slice(0, 200) || "booking.pdf", data };
    else if (IMPORT_IMAGE_TYPES.includes(file.type)) source = { type: "image", mimeType: file.type, data };
    else return fail("Choose a PDF or a PNG, JPEG, WebP or GIF screenshot.");
  } else if (typeof text === "string" && text.trim()) {
    if (text.length > MAX_IMPORT_TEXT) return fail(`Paste up to ${MAX_IMPORT_TEXT.toLocaleString("en")} characters.`);
    source = { type: "text", text: text.trim() };
  } else {
    return fail("Choose a confirmation file or paste its text.");
  }

  try {
    const { reader, pdfAsText, ...booking } = await readBookingConfirmation({ ai, gatewayId, openAiKey, source, signal: request.signal, ...(pdfTextExtraction ? {} : { extractPdfText: null }) });
    console.log("Booking import read", { reader, source: source.type, pdfAsText });
    // Only look up the map place when the form has none, since each lookup is a billed Places request.
    if (form.get("findPlace") === "1" && booking.name) {
      const mapsKey = (env as typeof env & { GOOGLE_MAPS_API_KEY?: string }).GOOGLE_MAPS_API_KEY;
      const query = `${booking.name} ${booking.address}`.trim().slice(0, 200);
      const result = await searchPlaces(query, mapsKey, request.signal).catch(() => null);
      booking.place = result?.status === 200 ? result.body.places[0] ?? null : null;
    }
    return reply({ ok: true, booking });
  } catch (error) {
    if (error instanceof BookingImportError) return fail(error.message, error.status);
    return fail("Could not read the confirmation. Please try again.", 500);
  }
}
