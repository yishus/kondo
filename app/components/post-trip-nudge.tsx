import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { PostTripNudge as Nudge } from "../post-trip-nudge.server";
import { Icon } from "./icon";

/** A dismissible home-page prompt after a trip ends. Dismissal is a per-device convenience. */
export function PostTripNudge({ nudge }: { nudge: Nudge }) {
  const key = `kondo:post-trip:${nudge.tripId}:${nudge.kind}`;
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try { setHidden(window.localStorage.getItem(key) === "1"); } catch { setHidden(false); }
  }, [key]);
  if (hidden) return null;
  const dismiss = () => {
    try { window.localStorage.setItem(key, "1"); } catch { /* ignore */ }
    setHidden(true);
  };
  const review = nudge.kind === "review";
  return <section aria-label="After your trip" className="mb-8 flex items-start gap-3 rounded-xl border border-border bg-surface p-4">
    <Icon name={review ? "check" : "sparkle"} width="18" height="18" className="mt-0.5 shrink-0 text-primary" />
    <div className="min-w-0 flex-1">
      <h2 className="text-[14px] font-medium wrap-anywhere">{review ? `How was ${nudge.title}?` : `Learn from ${nudge.title}`}</h2>
      <p className="mt-0.5 text-[13px] text-muted-foreground">{review
        ? `${nudge.unanswered} ${nudge.unanswered === 1 ? "stop isn't" : "stops aren't"} marked yet. Note what you did, skipped, or loved so Sol learns your taste.`
        : "Sol can suggest updates to your travel style based on this trip."}</p>
      <Link to={nudge.path} className="mt-3 inline-flex min-h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover">
        {review ? "Review the trip" : "See suggestions"}<Icon name="arrow" width="14" height="14" />
      </Link>
    </div>
    <button type="button" onClick={dismiss} aria-label="Dismiss" className="grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><Icon name="close" width="16" height="16" /></button>
  </section>;
}
