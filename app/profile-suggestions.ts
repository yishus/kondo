import { MAX_TRAVEL_STYLE, travelInterests, travelPaces, type TravelProfile } from "./travel-profile";

export const MAX_SUGGESTIONS = 6;
export const MAX_STYLE_NOTE = 200;
export const MAX_SUGGESTION_REASON = 300;

export const suggestionKinds = ["add_style_note", "set_pace", "add_interest", "remove_interest"] as const;
export type SuggestionKind = typeof suggestionKinds[number];
export type ProfileSuggestion = { id: string; kind: SuggestionKind; value: string; reason: string };

const interestLabel = (value: string) => travelInterests[value as keyof typeof travelInterests] ?? value;

export function describeSuggestion({ kind, value }: Pick<ProfileSuggestion, "kind" | "value">) {
  if (kind === "add_style_note") return `Add to your travel style: “${value}”`;
  if (kind === "set_pace") return `Change your pace to ${travelPaces[value as keyof typeof travelPaces] ?? value}`;
  if (kind === "add_interest") return `Add the interest ${interestLabel(value)}`;
  return `Remove the interest ${interestLabel(value)}`;
}

/** Validate one model-proposed change against the current profile. Redundant changes are dropped. */
export function readSuggestion(value: unknown, profile: TravelProfile): Omit<ProfileSuggestion, "id"> | null {
  if (!value || typeof value !== "object") return null;
  const { kind, value: raw, reason: rawReason } = value as Record<string, unknown>;
  if (typeof kind !== "string" || !(suggestionKinds as readonly string[]).includes(kind) || typeof raw !== "string" || typeof rawReason !== "string") return null;
  const text = raw.trim();
  const reason = rawReason.trim().slice(0, MAX_SUGGESTION_REASON);
  if (kind === "add_style_note") {
    if (!text || text.length > MAX_STYLE_NOTE || profile.style.toLowerCase().includes(text.toLowerCase())) return null;
  } else if (kind === "set_pace") {
    if (!Object.hasOwn(travelPaces, text) || profile.pace === text) return null;
  } else {
    if (!Object.hasOwn(travelInterests, text)) return null;
    if ((kind === "add_interest") === profile.interests.includes(text)) return null;
  }
  return { kind: kind as SuggestionKind, value: text, reason };
}

/** Apply an accepted suggestion to the profile being edited. The traveler still saves the form. */
export function applySuggestion(profile: TravelProfile, { kind, value }: Pick<ProfileSuggestion, "kind" | "value">): TravelProfile | null {
  if (kind === "add_style_note") {
    const style = profile.style.trim() ? `${profile.style.trimEnd()}\n${value}` : value;
    return style.length > MAX_TRAVEL_STYLE ? null : { ...profile, style };
  }
  if (kind === "set_pace") return { ...profile, pace: value as TravelProfile["pace"] };
  if (kind === "add_interest") return profile.interests.includes(value) ? profile : { ...profile, interests: [...profile.interests, value] };
  return { ...profile, interests: profile.interests.filter((interest) => interest !== value) };
}
