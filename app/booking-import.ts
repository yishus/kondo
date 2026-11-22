import type { PlaceSearchResult } from "./card-location";
import { zonedDateTime } from "./timezones";

/** Details read from a booking confirmation; empty strings mean "not stated". */
export type BookingImport = {
  name: string;
  address: string;
  kind: "hotel" | "airbnb" | "";
  bookedVia: string;
  checkIn: string;
  checkOut: string;
  totalCost: string;
  currency: string;
  /** A currency the document used that the app does not support, so the user can be told. */
  unsupportedCurrency: string;
  freeCancellation: boolean;
  cancellationUntil: string;
  cancellationTimezone: string;
  confirmationNumber: string;
  notes: string;
  /** The Google place matching the name and address, when one was looked up. */
  place: PlaceSearchResult | null;
};

export type BookingImportResponse = { ok: true; booking: BookingImport } | { ok: false; error: string };

/** Re-express a YYYY-MM-DDTHH:mm wall time from one zone in another; null when the time does not exist there. */
export function convertWallTime(value: string, from: string, to: string) {
  const instant = zonedDateTime(value.slice(0, 10), value.slice(11, 16), from);
  if (!instant) return null;
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
      timeZone: to, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(instant).map(({ type, value: part }) => [type, part]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  } catch {
    return null;
  }
}
