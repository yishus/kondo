import { useEffect, useState } from "react";
import { useFetcher } from "react-router";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { MAX_JOURNAL_SUMMARY } from "../journal-summary";
import { MarkdownContent } from "./markdown-content";
import { Icon } from "./icon";

type Summary = { summary: string; status: "draft" | "approved"; updatedAt: string } | null;
type Result = { ok: true; intent: string } | { ok: false; intent: string; error: string };

const primaryButton = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md bg-primary px-3.5 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-[.45]";
const secondaryButton = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3 text-[13px] font-medium text-secondary-foreground hover:bg-muted hover:text-foreground disabled:opacity-[.45]";

/** Journal → draft summary → traveler edits and approves. Only approved summaries feed travel-style suggestions. */
export function JournalSummaryCard({ action, entryCount, summary, newerEntries }: { action: string; entryCount: number; summary: Summary; newerEntries: boolean }) {
  const fetcher = useFetcher<Result>();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(summary?.summary ?? "");
  // A new draft or approval from the server replaces the local text.
  useEffect(() => { setText(summary?.summary ?? ""); setEditing(false); }, [summary?.summary, summary?.status, summary?.updatedAt]);
  if (!entryCount) return null;
  const pending = fetcher.state !== "idle" ? fetcher.formData?.get("intent") : null;
  const busy = Boolean(pending);
  const error = fetcher.state === "idle" && fetcher.data && !fetcher.data.ok ? fetcher.data.error : null;
  const submit = (intent: string, extra: Record<string, string> = {}) => fetcher.submit({ intent, ...extra }, { method: "post", action });
  const generate = <button type="button" className={summary ? secondaryButton : primaryButton} disabled={busy} onClick={() => submit("generate")}>
    {pending === "generate" ? "Reading your journal…" : summary ? "Summarize again" : "Summarize my journal"}
  </button>;
  const showEditor = summary && (summary.status === "draft" || editing);
  return <section aria-labelledby="journal-summary-heading" className="mt-4 rounded-xl border border-border bg-surface p-4">
    <h3 id="journal-summary-heading" className="flex items-center gap-1.5 text-[15px] font-semibold"><Icon name="notes" width="16" height="16" />From your journal</h3>
    {!summary && <>
      <p className="mt-1 text-[13px] leading-[1.6] text-muted-foreground">Sol can read your {entryCount === 1 ? "journal entry" : `${entryCount} journal entries`} from this trip and summarize what they say about your taste. You review the summary first, and only an approved summary is used to suggest changes to your travel style.</p>
      <div className="mt-3">{generate}</div>
    </>}
    {showEditor && <div className="mt-2 grid gap-3">
      <p className="text-[13px] leading-[1.6] text-muted-foreground">{summary.status === "draft" ? "Here's what Sol took from your journal. Edit anything that's wrong or too personal, then approve it." : "Edit your approved summary."} Only you can see it.</p>
      <label className="sr-only" htmlFor="journal-summary-text">Journal summary</label>
      <textarea id="journal-summary-text" rows={6} maxLength={MAX_JOURNAL_SUMMARY} value={text} disabled={busy} onChange={(event) => setText(event.target.value)}
        className="w-full rounded-md border border-border bg-surface p-2.5 text-[14px] leading-[1.55] text-foreground focus-visible:border-primary focus-visible:outline-1 focus-visible:outline-primary" />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryButton} disabled={busy || !text.trim()} onClick={() => submit("approve", { summary: text })}>
          <Icon name="check" width="14" height="14" />{pending === "approve" ? "Saving…" : summary.status === "draft" ? "Approve" : "Save"}
        </button>
        {summary.status === "approved"
          ? <button type="button" className={secondaryButton} disabled={busy} onClick={() => { setText(summary.summary); setEditing(false); }}>Cancel</button>
          : <button type="button" className={secondaryButton} disabled={busy} onClick={() => submit("discard")}>Discard</button>}
        {summary.status === "draft" && generate}
      </div>
    </div>}
    {summary?.status === "approved" && !editing && <div className="mt-2">
      <p className="flex items-start gap-1.5 text-xs text-success"><Icon name="check" width="14" height="14" className="mt-px shrink-0" />Approved. Used when Sol suggests changes to your travel style. Only you can see it.</p>
      <div className="mt-2 rounded-lg bg-muted p-3 text-[14px]"><MarkdownContent><Markdown remarkPlugins={[remarkGfm]}>{summary.summary}</Markdown></MarkdownContent></div>
      {newerEntries && <p className="mt-2 text-xs text-muted-foreground">You've written journal entries since this summary.</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={secondaryButton} disabled={busy} onClick={() => setEditing(true)}>Edit</button>
        {generate}
        <button type="button" className={secondaryButton} disabled={busy} onClick={() => submit("discard")}>{pending === "discard" ? "Removing…" : "Remove"}</button>
      </div>
    </div>}
    {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
  </section>;
}
