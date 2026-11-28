import { useEffect, useId, useRef, useState } from "react";
import { Form } from "react-router";

import { Icon } from "./icon";
import { TimezoneField, TimezoneOptions } from "./timezone-field";

const inputClass = "w-full min-w-0 min-h-9 py-2 px-2.5 border border-border rounded-md bg-surface text-foreground text-[14px] font-normal leading-[1.45] [outline:none] transition-[border-color] duration-150 [&:hover:not(:disabled)]:border-input focus-visible:border-primary focus-visible:[outline:1px_solid_var(--primary)] focus-visible:outline-offset-0 aria-invalid:border-destructive disabled:opacity-[.5] disabled:cursor-not-allowed [@media(max-width:_760px)]:min-h-11 [@media(max-width:_760px)]:text-base";
const labelClass = "grid gap-1.5 text-secondary-foreground text-[13px] font-medium min-w-0";
const ghostButtonClass = "inline-flex min-h-8.5 shrink-0 items-center justify-center gap-1.5 py-1.75 px-2.5 border border-transparent rounded-md text-secondary-foreground text-[13px] font-medium leading-normal text-center transition-[background-color,border-color] duration-150 [&:hover:not(:disabled)]:bg-muted [&:hover:not(:disabled)]:text-foreground disabled:opacity-[.45] disabled:cursor-not-allowed [@media(max-width:_760px)]:min-h-11";
export const primaryButtonClass = "inline-flex min-h-8.5 shrink-0 items-center justify-center gap-1.5 py-1.75 px-2.5 border border-transparent rounded-md text-primary-foreground text-[13px] font-medium leading-normal text-center transition-[background-color,border-color] duration-150 [&:hover:not(:disabled)]:bg-primary-hover [&:hover:not(:disabled)]:text-primary-foreground disabled:opacity-[.45] disabled:cursor-not-allowed bg-primary";

export type AddTripError = { field: "title" | "dates" | "timezone" | "owners"; error: string };

export function AddTripDialog({ open, onClose, error, submitting }: {
  open: boolean;
  onClose: () => void;
  error: AddTripError | null;
  submitting: boolean;
}) {
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const [startDate, setStartDate] = useState("");
  const [ownerRows, setOwnerRows] = useState<number[]>([]);
  const nextOwnerRow = useRef(0);
  const errorId = `${id}-error`;
  const describedBy = (field: AddTripError["field"]) => error?.field === field ? errorId : undefined;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // Like the card dialog, avoid popping the keyboard over a full-screen sheet on mobile.
      if (!window.matchMedia("(max-width: 760px)").matches) titleRef.current?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  function addOwnerRow() {
    const row = nextOwnerRow.current++;
    setOwnerRows((rows) => [...rows, row]);
    // Focus the new email field once it renders.
    requestAnimationFrame(() => document.getElementById(`${id}-owner-${row}`)?.focus());
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={`${id}-title`}
      className="m-auto w-[min(32rem,calc(100%-2rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-[10px] border border-border bg-surface p-0 text-foreground text-[14px] shadow-[0_8px_36px_rgb(0_0_0/12%)] backdrop:bg-black/25 [@media(max-width:_760px)]:m-0 [@media(max-width:_760px)]:h-dvh [@media(max-width:_760px)]:max-h-dvh [@media(max-width:_760px)]:w-full [@media(max-width:_760px)]:max-w-full [@media(max-width:_760px)]:rounded-none [@media(max-width:_760px)]:border-0"
      onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <Form
        method="post"
        className="grid gap-5 p-5 [@media(max-width:_760px)]:min-h-full [@media(max-width:_760px)]:grid-rows-[auto_auto_auto_auto_auto_1fr_auto] [@media(max-width:_760px)]:pt-[max(1.25rem,env(safe-area-inset-top))]"
      >
        <input type="hidden" name="intent" value="create-trip" />
        <div className="flex items-center justify-between gap-3">
          <h2 id={`${id}-title`} className="text-[16px] font-semibold tracking-[-.02em]">Add a trip</h2>
          <button type="button" className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground [@media(max-width:_760px)]:size-11" aria-label="Close" onClick={onClose}>
            <Icon name="close" width="18" height="18" />
          </button>
        </div>

        <label className={labelClass}>
          Title
          <input
            className={inputClass}
            name="title"
            type="text"
            maxLength={100}
            placeholder="e.g. Japan in spring"
            required
            ref={titleRef}
            disabled={submitting}
            aria-invalid={error?.field === "title"}
            aria-describedby={describedBy("title")}
          />
        </label>

        <fieldset className="grid gap-1.5 min-w-0" aria-describedby={describedBy("dates")}>
          <legend className="mb-1.5 text-secondary-foreground text-[13px] font-medium">
            Dates <span className="font-normal text-muted-foreground">(optional)</span>
          </legend>
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1 text-muted-foreground text-[12px] min-w-0">
              Start
              <input className={inputClass} name="startDate" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} disabled={submitting} aria-invalid={error?.field === "dates"} />
            </label>
            <label className="grid gap-1 text-muted-foreground text-[12px] min-w-0">
              End
              <input className={inputClass} name="endDate" type="date" min={startDate || undefined} disabled={submitting} aria-invalid={error?.field === "dates"} />
            </label>
          </div>
          <p className="text-muted-foreground text-[12px]">Each date becomes a day on the planner. You can add days later too.</p>
        </fieldset>

        <div className="grid gap-1.5">
          <TimezoneField label="Time zone (optional)" placeholder="e.g. Asia/Tokyo" disabled={submitting} />
          <TimezoneOptions />
        </div>

        <fieldset className="grid gap-2 min-w-0" aria-describedby={describedBy("owners")}>
          <legend className="mb-1 text-secondary-foreground text-[13px] font-medium">
            Trip owners <span className="font-normal text-muted-foreground">(optional)</span>
          </legend>
          <p className="text-muted-foreground text-[12px]">You’re an owner. Add people who have a Kondo account by their email, and they can edit the trip too.</p>
          {ownerRows.map((row, index) => (
            <div key={row} className="flex items-center gap-2">
              <input
                id={`${id}-owner-${row}`}
                className={inputClass}
                name="ownerEmail"
                type="email"
                autoComplete="off"
                placeholder="friend@example.com"
                aria-label={`Owner ${index + 1} email`}
                disabled={submitting}
                aria-invalid={error?.field === "owners"}
              />
              <button type="button" className={ghostButtonClass} aria-label={`Remove owner ${index + 1}`} disabled={submitting}
                onClick={() => setOwnerRows((rows) => rows.filter((other) => other !== row))}>
                <Icon name="close" width="16" height="16" />
              </button>
            </div>
          ))}
          <button type="button" className={`${ghostButtonClass} justify-self-start -ml-2.5`} onClick={addOwnerRow} disabled={submitting}>
            <Icon name="plus" width="16" height="16" />Add owner
          </button>
        </fieldset>

        <div>{error && <p role="alert" id={errorId} className="text-sm font-medium text-destructive">{error.error}</p>}</div>

        <div className="flex justify-end gap-1.5 border-t border-border pt-4 [@media(max-width:_760px)]:pb-[max(0px,env(safe-area-inset-bottom))]">
          <button type="button" className={ghostButtonClass} onClick={onClose}>Cancel</button>
          <button type="submit" className={`${primaryButtonClass} [@media(max-width:_760px)]:min-h-11`} disabled={submitting}>
            {submitting ? "Creating…" : "Create trip"}
          </button>
        </div>
      </Form>
    </dialog>
  );
}
