export const MAX_TRAVEL_STYLE = 4000;
export const MAX_HARD_CONSTRAINTS = 1000;

export const travelPaces = { relaxed: "Relaxed", balanced: "Balanced", packed: "Packed" } as const;
export const travelBudgets = { low: "Budget", mid: "Mid-range", splurge: "Splurge" } as const;
export const travelInterests = {
  food: "Food", coffee: "Coffee & cafés", markets: "Markets", nightlife: "Nightlife", hiking: "Hiking",
  nature: "Nature", beaches: "Beaches", museums: "Art & museums", history: "History", architecture: "Architecture",
  culture: "Local culture", shopping: "Shopping", photography: "Photography",
} as const;

export type TravelPace = keyof typeof travelPaces;
export type TravelBudget = keyof typeof travelBudgets;
export type TravelProfile = {
  style: string;
  pace: TravelPace | null;
  budget: TravelBudget | null;
  interests: string[];
  hardConstraints: string;
};

export const emptyTravelProfile: TravelProfile = { style: "", pace: null, budget: null, interests: [], hardConstraints: "" };

export function isEmptyTravelProfile(profile: TravelProfile) {
  return !profile.style.trim() && !profile.pace && !profile.budget && !profile.interests.length && !profile.hardConstraints.trim();
}

/** Validate a submitted profile form. Unknown choices are rejected, not silently dropped. */
export function readTravelProfile(form: FormData): { ok: true; profile: TravelProfile } | { ok: false; error: string } {
  const text = (key: string) => { const value = form.get(key); return typeof value === "string" ? value.trim() : ""; };
  const style = text("style");
  const hardConstraints = text("hardConstraints");
  const pace = text("pace");
  const budget = text("budget");
  const interests = form.getAll("interests");
  if (style.length > MAX_TRAVEL_STYLE) return { ok: false, error: `Keep your travel style under ${MAX_TRAVEL_STYLE} characters.` };
  if (hardConstraints.length > MAX_HARD_CONSTRAINTS) return { ok: false, error: `Keep your must-knows under ${MAX_HARD_CONSTRAINTS} characters.` };
  if (pace && !Object.hasOwn(travelPaces, pace)) return { ok: false, error: "Choose a pace from the list." };
  if (budget && !Object.hasOwn(travelBudgets, budget)) return { ok: false, error: "Choose a budget from the list." };
  if (interests.some((value) => typeof value !== "string" || !Object.hasOwn(travelInterests, value))) return { ok: false, error: "Choose interests from the list." };
  return { ok: true, profile: {
    style, hardConstraints,
    pace: (pace || null) as TravelPace | null,
    budget: (budget || null) as TravelBudget | null,
    interests: [...new Set(interests as string[])],
  } };
}
