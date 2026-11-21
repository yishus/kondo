import { useEffect, useId, useRef, useState } from "react";

import { googleMapsUrl, type PlaceSearchResponse, type PlaceSearchResult, type PlaceSuggestion, type PlaceSuggestionResponse } from "../card-location";

function GoogleMapsAttribution() {
  return <p className="mt-2 text-xs font-normal whitespace-nowrap text-muted-foreground" translate="no">Google Maps</p>;
}

// Wait for typing to pause before searching, so each keystroke is not a Google request.
const SEARCH_DELAY_MS = 400;
const isLink = (text: string) => /^https?:\/\//i.test(text.trim());

// Link lookups already return full places; autocomplete suggestions load details when chosen.
type Result = PlaceSuggestion & { place?: PlaceSearchResult };

function PlaceAttributions({ place }: { place: PlaceSearchResult }) {
  return place.attributions.map((attribution, index) => (
    <p key={index} className="px-3 pb-2 text-xs text-muted-foreground">
      {attribution.uri ? <a href={attribution.uri} target="_blank" rel="noopener noreferrer" className="underline">{attribution.provider}</a> : attribution.provider}
    </p>
  ));
}

export function GoogleMapsPlacePicker({ tripId, label, value, onChange, disabled, optional = false, initialQuery = "" }: {
  tripId: string;
  label: string;
  value: { name: string; query: string; placeId?: string | null } | null;
  onChange: (place: PlaceSearchResult | null, query: string) => void;
  disabled: boolean;
  optional?: boolean;
  initialQuery?: string;
}) {
  const id = useId();
  const listboxId = `${id}-results`;
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<Result[] | null>(null);
  const [selected, setSelected] = useState<PlaceSearchResult | null>(null);
  const [pending, setPending] = useState<"search" | "place" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const controllerRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // One token groups the suggestions typed toward a place with the details
  // request for it, which Google bills as a single session.
  const sessionRef = useRef<string | null>(null);
  useEffect(() => () => {
    controllerRef.current?.abort();
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  function cancelSearch() {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    controllerRef.current?.abort();
    setPending(null);
  }

  function clearSearch() {
    cancelSearch();
    setResults(null);
    setError(null);
    setOpen(false);
    setActiveIndex(-1);
  }

  function choose(place: PlaceSearchResult) {
    // Store a readable query, never the pasted URL (which can be very long).
    onChange(place, `${place.name} ${place.address}`.trim().slice(0, 200));
    setSelected(place);
    clearSearch();
    setQuery("");
  }

  /** Fetch from the place search route, returning null when superseded. */
  async function request<T extends { error: string | null }>(params: Record<string, string>, kind: "search" | "place") {
    // Keep the previous suggestions visible until the new ones arrive.
    cancelSearch();
    setError(null);
    const controller = new AbortController();
    controllerRef.current = controller;
    setPending(kind);
    try {
      // Read this JSON resource directly so searching never submits the card form.
      const response = await fetch(`/trips/${encodeURIComponent(tripId)}/places?${new URLSearchParams(params)}`, {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      const result = await response.json() as T;
      if (controller.signal.aborted) return null;
      if (!response.ok || result.error) {
        setError(result.error || "Could not search Google Maps. Please try again.");
        return null;
      }
      return result;
    } catch {
      if (!controller.signal.aborted) setError("Could not search Google Maps. Please try again.");
      return null;
    } finally {
      if (!controller.signal.aborted) setPending(null);
    }
  }

  function showResults(next: Result[]) {
    setResults(next);
    setActiveIndex(-1);
    setOpen(true);
  }

  async function search(input = query) {
    const text = input.trim();
    if (text.length < 2 || disabled) return;
    if (isLink(text)) {
      const result = await request<PlaceSearchResponse>({ q: text }, "search");
      if (!result) return;
      if (result.resolved && result.places.length === 1) choose(result.places[0]);
      else showResults(result.places.map((place) => ({ placeId: place.id, name: place.name, address: place.address, place })));
      return;
    }
    sessionRef.current ??= crypto.randomUUID();
    const result = await request<PlaceSuggestionResponse>({ input: text, session: sessionRef.current }, "search");
    if (result) showResults(result.suggestions);
  }

  async function pick(item: Result) {
    if (item.place) return choose(item.place);
    setOpen(false);
    sessionRef.current ??= crypto.randomUUID();
    const result = await request<PlaceSearchResponse>({ placeId: item.placeId, session: sessionRef.current }, "place");
    if (!result?.places[0]) return;
    // Details end the session; the next search starts a new one.
    sessionRef.current = null;
    choose(result.places[0]);
  }

  return (
    <fieldset className="grid min-w-0 gap-3 pt-4.5 border-t border-t-border [&_>_legend]:float-left [&_>_legend]:w-full [&_>_legend]:mb-0 [&_>_legend_+_*]:clear-both" disabled={disabled}>
      <legend className="text-secondary-foreground text-[13px] font-medium">{label} {optional && <span className="font-normal text-muted-foreground">(optional)</span>}</legend>
      {value && (
        <div className="py-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 text-xs">
              <p className="font-medium wrap-break-word">{selected?.name ?? value.name}</p>
              {selected?.address && <p className="mt-1 text-xs wrap-break-word text-muted-foreground">{selected.address}</p>}
              <a className="mt-1 inline-block text-secondary-foreground hover:underline" href={googleMapsUrl(selected?.id ?? value.placeId ?? "", value.query)} target="_blank" rel="noopener noreferrer">
                View on Google Maps <span aria-hidden="true">↗</span>
              </a>
            </div>
            <button type="button" className="inline-flex min-h-8.5 items-center justify-center gap-1.5 py-1.75 px-2.5 border border-transparent rounded-md text-secondary-foreground text-[13px] font-medium leading-normal text-center transition-[background-color,border-color] duration-150 [&:hover:not(:disabled)]:bg-muted [&:hover:not(:disabled)]:text-foreground disabled:opacity-[.45] disabled:cursor-not-allowed shrink-0" onClick={() => {
              onChange(null, "");
              setSelected(null);
              clearSearch();
            }}>Remove location</button>
          </div>
          {selected && <><PlaceAttributions place={selected} /><GoogleMapsAttribution /></>}
        </div>
      )}
      {!value && <>
      <label className="sr-only" htmlFor={id}>{label}</label>
      <div className="relative">
        <input id={id} type="search" value={query} maxLength={8192} autoComplete="off"
          role="combobox" aria-autocomplete="list" aria-expanded={open && Boolean(results?.length)} aria-controls={listboxId}
          aria-activedescendant={open && activeIndex >= 0 ? `${listboxId}-${activeIndex}` : undefined}
          className="w-full min-w-0 min-h-9 py-2 px-2.5 border border-border rounded-md bg-surface text-foreground text-[14px] font-normal leading-[1.45] [outline:none] transition-[border-color] duration-150 [&:hover:not(:disabled)]:border-input focus-visible:border-primary focus-visible:[outline:1px_solid_var(--primary)] focus-visible:outline-offset-0 aria-invalid:border-destructive disabled:opacity-[.5] disabled:cursor-not-allowed"
          placeholder="Place name or Google Maps URL"
          onChange={(event) => {
            const text = event.target.value;
            setQuery(text);
            cancelSearch();
            // Pasted links search immediately; a typed link waits for Enter.
            if (text.trim().length < 2 || isLink(text)) { clearSearch(); return; }
            timerRef.current = setTimeout(() => void search(text), SEARCH_DELAY_MS);
          }}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text").trim();
            if (!isLink(text)) return;
            event.preventDefault();
            setQuery(text);
            void search(text);
          }}
          onFocus={() => { if (results?.length) setOpen(true); }}
          onBlur={() => setOpen(false)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            const count = results?.length ?? 0;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              if (!count) return;
              event.preventDefault();
              setOpen(true);
              setActiveIndex((index) => event.key === "ArrowDown" ? (index + 1) % count : (index <= 0 ? count : index) - 1);
            } else if (event.key === "Enter") {
              event.preventDefault();
              if (open && results && activeIndex >= 0) void pick(results[activeIndex]);
              else void search();
            } else if (event.key === "Escape" && open) {
              // Close the dropdown without also closing the card dialog.
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
              setActiveIndex(-1);
            }
          }}
        />
        {open && results && results.length > 0 && (
          <div className="absolute inset-x-0 top-full z-10 mt-1 rounded-md border border-border bg-surface p-1 shadow-[0_8px_24px_rgb(0_0_0/12%)]">
            <ul id={listboxId} role="listbox" aria-label={`${label} suggestions`} className="max-h-60 overflow-y-auto">
              {results.map((item, index) => (
                <li key={item.placeId} id={`${listboxId}-${index}`} role="option" aria-selected={index === activeIndex}
                  className="cursor-pointer rounded-md border-b border-border last:border-b-0 text-secondary-foreground hover:bg-muted aria-selected:bg-muted aria-selected:text-foreground"
                  // Choose on mousedown so the input's blur does not close the list first.
                  onMouseDown={(event) => { event.preventDefault(); void pick(item); }}
                  onMouseEnter={() => setActiveIndex(index)}>
                  <div className="py-1.75 px-2.5 text-[13px] font-medium leading-normal">
                    <span className="block wrap-break-word">{item.name}</span>
                    <span className="mt-0.5 block text-xs font-normal wrap-break-word text-muted-foreground">{item.address}</span>
                  </div>
                  {item.place && <PlaceAttributions place={item.place} />}
                </li>
              ))}
            </ul>
            <GoogleMapsAttribution />
          </div>
        )}
      </div>
      <div role="status" className="text-xs text-muted-foreground">
        {pending === "place" ? "Loading place…" : pending ? "Searching Google Maps…" : results ? results.length ? `${results.length} places found.` : "No places found. Try a different name or include the city." : ""}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </>}
    </fieldset>
  );
}
