// Booking PDFs from Booking.com, Agoda, Airbnb and hotel systems usually have a text layer.
// Reading it lets Clairic take the PDF as text, which costs far fewer tokens than rendered
// page images and has no page limit.
const MAX_PAGES = 30;
// Fewer readable characters than this means a scanned or image-only PDF.
const MIN_TEXT_CHARS = 100;

/** The PDF's text layer, or "" when it has none (scanned), is encrypted, or cannot be parsed. */
export async function pdfText(data: ArrayBuffer, maxChars: number) {
  try {
    // Loaded on demand so PDF.js does not add to every request's startup.
    const { extractText, getDocumentProxy } = await import("unpdf");
    // PDF.js may detach the buffer it is given, so hand it a copy.
    const pdf = await getDocumentProxy(new Uint8Array(data.slice(0)));
    try {
      if (pdf.numPages > MAX_PAGES) return "";
      const { text } = await extractText(pdf, { mergePages: true });
      const cleaned = text.replace(/[ \t\u00a0]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
      return cleaned.replace(/\s/g, "").length >= MIN_TEXT_CHARS ? cleaned.slice(0, maxChars) : "";
    } finally {
      await pdf.loadingTask.destroy().catch(() => undefined);
    }
  } catch {
    return "";
  }
}
