import type { PlaceSearchResponse, PlaceSearchResult, PlaceSuggestionResponse } from "./card-location";
import { resolveGoogleMapsLink } from "./google-maps-link.server";

const PLACE_FIELDS = ["id", "displayName", "formattedAddress", "attributions", "primaryType", "types"];
const UNAVAILABLE = "Place search is unavailable right now. You can still save your card without changing its location.";
const FAILED = "Could not search Google Maps. Please try again in a moment.";
// Google accepts URL-safe base64 session tokens of at most 36 characters.
const SESSION_TOKEN = /^[A-Za-z0-9_-]{1,36}$/;

type GooglePlace = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  attributions?: { provider?: string; providerUri?: string }[];
  primaryType?: string;
  types?: string[];
};

function toPlaceResult(place: GooglePlace): PlaceSearchResult[] {
  if (!place.id || !place.displayName?.text) return [];
  return [{
    id: place.id,
    name: place.displayName.text,
    address: place.formattedAddress ?? "",
    primaryType: place.primaryType,
    types: place.types,
    attributions: (place.attributions ?? []).flatMap((attribution) => attribution.provider ? [{
      provider: attribution.provider,
      uri: attribution.providerUri?.startsWith("https://") ? attribution.providerUri : null,
    }] : []),
  }];
}

const requestSignal = (signal?: AbortSignal) => signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000);

/**
 * Suggest places while someone types. Autocomplete requests that share a session
 * token are billed together with the Place Details request that ends the session.
 */
export async function suggestPlaces(input: string, sessionToken: string, apiKey: string | undefined, signal?: AbortSignal): Promise<{
  status: number;
  body: PlaceSuggestionResponse;
}> {
  const fail = (error: string, status: number) => ({ status, body: { suggestions: [], error } });
  const text = input.trim();
  if (text.length < 2 || text.length > 200) return fail("Enter a place name or address between 2 and 200 characters.", 400);
  if (!SESSION_TOKEN.test(sessionToken)) return fail("Invalid search session.", 400);
  if (!apiKey?.trim()) return fail(UNAVAILABLE, 503);

  try {
    const response = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey },
      body: JSON.stringify({ input: text, sessionToken }),
      signal: requestSignal(signal),
    });
    if (!response.ok) return fail(FAILED, 502);
    const result = await response.json() as { suggestions?: { placePrediction?: {
      placeId?: string;
      text?: { text?: string };
      structuredFormat?: { mainText?: { text?: string }; secondaryText?: { text?: string } };
    } }[] };
    const suggestions = (result.suggestions ?? []).flatMap(({ placePrediction: prediction }) => {
      const name = prediction?.structuredFormat?.mainText?.text ?? prediction?.text?.text;
      if (!prediction?.placeId || !name) return [];
      return [{ placeId: prediction.placeId, name, address: prediction.structuredFormat?.secondaryText?.text ?? "" }];
    });
    return { status: 200, body: { suggestions, error: null } };
  } catch {
    return fail(FAILED, 502);
  }
}

/** Load a chosen suggestion, ending its autocomplete session. */
export async function placeDetails(placeId: string, sessionToken: string, apiKey: string | undefined, signal?: AbortSignal): Promise<{
  status: number;
  body: PlaceSearchResponse;
}> {
  const fail = (error: string, status: number) => ({ status, body: { places: [], error } });
  if (!/^[A-Za-z0-9_-]{1,512}$/.test(placeId) || !SESSION_TOKEN.test(sessionToken)) return fail("Could not load that place.", 400);
  if (!apiKey?.trim()) return fail(UNAVAILABLE, 503);

  try {
    const response = await fetch(`https://places.googleapis.com/v1/places/${placeId}?${new URLSearchParams({ sessionToken })}`, {
      headers: { "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": PLACE_FIELDS.join(",") },
      signal: requestSignal(signal),
    });
    if (!response.ok) return fail("Could not load that place. Please try again.", 502);
    const places = toPlaceResult(await response.json() as GooglePlace);
    return places.length ? { status: 200, body: { places, error: null, resolved: true } } : fail("Could not load that place. Please try again.", 502);
  } catch {
    return fail("Could not load that place. Please try again.", 502);
  }
}

export async function searchPlaces(query: string, apiKey: string | undefined, signal?: AbortSignal): Promise<{
  status: number;
  body: PlaceSearchResponse;
}> {
  const fail = (error: string, status: number) => ({ status, body: { places: [], error } });
  let textQuery = query.trim();
  const isLink = /^https?:\/\//i.test(textQuery);
  if (textQuery.length < 2 || textQuery.length > (isLink ? 8192 : 200)) {
    return fail("Enter a place name or address between 2 and 200 characters.", 400);
  }
  if (!apiKey?.trim()) {
    return fail(UNAVAILABLE, 503);
  }

  try {
    const timeoutSignal = requestSignal(signal);
    let link;
    if (isLink) {
      try {
        link = await resolveGoogleMapsLink(textQuery, timeoutSignal);
      } catch {
        return fail("Could not identify that Google Maps place. Try its Share link, or search by place name.", 400);
      }
      textQuery = link.query ?? "";
    }
    const placeId = link?.placeId;
    const response = await fetch(placeId ? `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}` : "https://places.googleapis.com/v1/places:searchText", {
      method: placeId ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": PLACE_FIELDS.map((field) => placeId ? field : `places.${field}`).join(","),
      },
      body: placeId ? undefined : JSON.stringify({ textQuery, pageSize: 5,
        ...(link?.coordinates ? { locationBias: { circle: { center: link.coordinates, radius: 500 } } } : {}),
      }),
      signal: timeoutSignal,
    });
    if (!response.ok) {
      // Do not return Google's raw errors, request headers, or credentials.
      return fail(FAILED, 502);
    }
    const result = await response.json() as GooglePlace & { places?: GooglePlace[] };
    const places = (placeId ? [result] : result.places ?? []).flatMap(toPlaceResult);
    return { status: 200, body: { places, error: null, resolved: Boolean(placeId) } };
  } catch {
    return fail(FAILED, 502);
  }
}
