import { useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";

import type { action as pushAction } from "../routes/push";
import { Icon } from "./icon";

const hintClass = "mt-1 text-[12px] leading-[1.6] text-muted-foreground";
const primaryButton = "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition-[background-color] duration-150 [&:hover:not(:disabled)]:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-[.45] [@media(max-width:_760px)]:min-h-11";
const secondaryButton = "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3 text-[13px] font-medium text-secondary-foreground transition-[background-color] duration-150 [&:hover:not(:disabled)]:bg-muted [&:hover:not(:disabled)]:text-foreground disabled:cursor-not-allowed disabled:opacity-[.45] [@media(max-width:_760px)]:min-h-11";

// Chrome and Edge's install prompt; not in the DOM typings.
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

type PushState = "loading" | "unsupported" | "needs-install" | "denied" | "off" | "on";

function applicationServerKey(base64Url: string) {
  const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64Url.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

function sameKey(current: ArrayBuffer | null, expected: Uint8Array) {
  if (!current || current.byteLength !== expected.length) return false;
  const bytes = new Uint8Array(current);
  return bytes.every((byte, index) => byte === expected[index]);
}

function isIos() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isInstalled() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** Install the app and turn push notifications on or off for this device. */
export function NotificationSettings({ vapidPublicKey }: { vapidPublicKey: string | null }) {
  const fetcher = useFetcher<typeof pushAction>();
  const [state, setState] = useState<PushState>("loading");
  const [subscription, setSubscription] = useState<PushSubscription | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [ios, setIos] = useState(false);
  const synced = useRef(false);

  function saveSubscription(next: PushSubscription) {
    const { keys } = next.toJSON();
    fetcher.submit({ intent: "subscribe", endpoint: next.endpoint, p256dh: keys?.p256dh ?? "", auth: keys?.auth ?? "" }, { method: "post", action: "/push" });
  }

  useEffect(() => {
    const standalone = isInstalled();
    setInstalled(standalone);
    setIos(isIos());
    const onInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
    };
    window.addEventListener("beforeinstallprompt", onInstallPrompt);
    window.addEventListener("appinstalled", onInstalled);

    (async () => {
      // iOS only offers push to apps added to the Home Screen.
      if (isIos() && !standalone) return setState("needs-install");
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setState("unsupported");
      if (Notification.permission === "denied") return setState("denied");
      const registration = await navigator.serviceWorker.register("/sw.js");
      let existing = await registration.pushManager.getSubscription();
      if (existing && vapidPublicKey && !sameKey(existing.options.applicationServerKey, applicationServerKey(vapidPublicKey))) {
        // Subscribed with VAPID keys the server no longer uses, so every push would fail.
        const staleEndpoint = existing.endpoint;
        await existing.unsubscribe();
        // Plain fetch: the fetcher is about to save the new subscription and would cancel this.
        const form = new FormData();
        form.set("intent", "unsubscribe");
        form.set("endpoint", staleEndpoint);
        await fetch("/push", { method: "POST", body: form }).catch(() => undefined);
        // Permission is already granted, but some browsers (Safari) only subscribe from a
        // tap; then this falls back to the "Turn on" button.
        existing = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey(vapidPublicKey) })
          .catch(() => null);
      }
      setSubscription(existing);
      setState(existing ? "on" : "off");
      // Re-send once per visit in case the server lost it or the browser rotated it.
      if (existing && vapidPublicKey && !synced.current) {
        synced.current = true;
        saveSubscription(existing);
      }
    })().catch((cause) => {
      console.error("Could not read notification settings", cause);
      setState("unsupported");
    });

    return () => {
      window.removeEventListener("beforeinstallprompt", onInstallPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function enable() {
    if (!vapidPublicKey) return;
    setError(null);
    setWorking(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const registration = await navigator.serviceWorker.register("/sw.js");
      const next = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey(vapidPublicKey) });
      saveSubscription(next);
      setSubscription(next);
      setState("on");
    } catch (cause) {
      console.error("Could not turn on notifications", cause);
      setError("Couldn’t turn on notifications on this device. Please try again.");
    } finally {
      setWorking(false);
    }
  }

  async function disable() {
    if (!subscription) return;
    setError(null);
    setWorking(true);
    try {
      const endpoint = subscription.endpoint;
      await subscription.unsubscribe();
      fetcher.submit({ intent: "unsubscribe", endpoint }, { method: "post", action: "/push" });
      setSubscription(null);
      setState("off");
    } catch (cause) {
      console.error("Could not turn off notifications", cause);
      setError("Couldn’t turn off notifications. Please try again.");
    } finally {
      setWorking(false);
    }
  }

  async function install() {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  }

  const result = fetcher.state === "idle" ? fetcher.data : undefined;
  const busy = working || fetcher.state !== "idle";

  return <section aria-labelledby="notifications-heading" className="mt-10 rounded-xl border border-border bg-surface p-4">
    <h2 id="notifications-heading" className="flex items-center gap-1.5 text-[15px] font-medium"><Icon name="clock" width="16" height="16" />App and notifications</h2>
    <p className={hintClass}>Get a notification on this device when a flight on one of your trips gets a gate, changes gate, is delayed or cancelled, or when the plane flying in for it is running late.</p>

    {!installed && (installPrompt
      ? <button type="button" className={`${secondaryButton} mt-3`} onClick={install}>Install Kondo as an app</button>
      : ios && <p className={`${hintClass} mt-3`}>To install Kondo on iPhone or iPad: in Safari, tap <strong className="font-medium text-foreground">Share</strong>, then <strong className="font-medium text-foreground">Add to Home Screen</strong>.</p>)}

    <div className="mt-3 flex flex-wrap items-center gap-2">
      {!vapidPublicKey ? <p className="text-[13px] text-muted-foreground">Notifications aren’t set up on this server yet.</p>
        : state === "loading" ? <p className="text-[13px] text-muted-foreground">Checking this device…</p>
        : state === "needs-install" ? <p className="text-[13px] text-muted-foreground">On iPhone and iPad, notifications work once Kondo is on your Home Screen. Add it, then open Kondo from there and come back to this page.</p>
        : state === "unsupported" ? <p className="text-[13px] text-muted-foreground">This browser can’t receive push notifications.</p>
        : state === "denied" ? <p className="text-[13px] text-muted-foreground">Notifications are blocked for Kondo. Allow them in your browser or phone settings, then reload this page.</p>
        : state === "off" ? <button type="button" className={primaryButton} onClick={enable} disabled={busy}>{busy ? "Turning on…" : "Turn on notifications"}</button>
        : <>
          <p className="mr-1 flex items-center gap-1.5 text-[13px] text-foreground"><Icon name="check" width="15" height="15" />On for this device</p>
          <button type="button" className={secondaryButton} disabled={busy} onClick={() => fetcher.submit({ intent: "test" }, { method: "post", action: "/push" })}>
            {fetcher.state !== "idle" && fetcher.formData?.get("intent") === "test" ? "Sending…" : "Send a test"}
          </button>
          <button type="button" className={secondaryButton} disabled={busy} onClick={disable}>Turn off</button>
        </>}
    </div>
    {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
    {result && !result.ok && <p role="alert" className="mt-2 text-sm text-destructive">{result.error}</p>}
    {result?.ok && result.intent === "test" && <p role="status" className="mt-2 text-xs text-success">Test sent. It should arrive in a few seconds.</p>}
  </section>;
}
