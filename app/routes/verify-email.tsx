import { data, Form, Link, redirect, useNavigation } from "react-router";

import type { Route } from "./+types/verify-email";
import {
  runAuthEndpoint,
  safeReturnTo,
  verifyEmailCallbackURL,
} from "../auth-forms.server";
import { getOptionalUser } from "../auth.server";
import { AuthShell } from "../components/app-shell";

const linkErrors: Record<string, string> = {
  TOKEN_EXPIRED: "This verification link has expired. Request a new one below.",
  INVALID_TOKEN: "This verification link isn't valid. Request a new one below.",
  USER_NOT_FOUND: "This verification link isn't valid. Request a new one below.",
};

export async function loader({ request }: Route.LoaderArgs) {
  const params = new URL(request.url).searchParams;
  const returnTo = safeReturnTo(params.get("returnTo"));
  // Opening a valid link signs the user in, then lands here.
  if (await getOptionalUser(request)) return redirect(returnTo);

  const errorCode = params.get("error");
  const reason = params.get("reason");
  return {
    email: (params.get("email") ?? "").trim().slice(0, 254),
    returnTo,
    reason: reason === "signup" || reason === "signin" ? reason : null,
    linkError: errorCode
      ? (linkErrors[errorCode] ?? "We couldn't verify your email. Request a new link below.")
      : null,
  };
}

export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  const email = String(form.get("email") ?? "").trim();
  const returnTo = safeReturnTo(form.get("returnTo"));
  if (!email) return data({ sent: false, error: "Enter your email address." }, { status: 400 });

  const response = await runAuthEndpoint(request, "send-verification-email", {
    email,
    callbackURL: verifyEmailCallbackURL(returnTo),
  });
  if (response.status === 429) {
    return data(
      { sent: false, error: "Too many requests. Wait a few minutes and try again." },
      { status: 429 },
    );
  }
  // The endpoint doesn't reveal whether the address has an account.
  return { sent: true, error: null };
}

export function meta() {
  return [{ title: "Verify your email · Kondo" }];
}

const inputClass = "w-full min-w-0 min-h-9 py-2 px-2.5 border border-border rounded-md bg-surface text-foreground text-[14px] font-normal leading-[1.45] [outline:none] transition-[border-color] duration-150 [&:hover:not(:disabled)]:border-input focus-visible:border-primary focus-visible:[outline:1px_solid_var(--primary)] focus-visible:outline-offset-0";

export default function VerifyEmail({ actionData, loaderData }: Route.ComponentProps) {
  const navigation = useNavigation();
  const busy = navigation.state === "submitting";
  const { email, returnTo, reason, linkError } = loaderData;

  const heading = linkError ? "Verification failed" : "Check your inbox";
  const intro = linkError
    ? linkError
    : reason === "signin"
      ? "Your email isn't verified yet. We sent a new verification link"
      : "We sent a verification link";

  return (
    <AuthShell>
      <h1 className="text-xl font-semibold tracking-tight">{heading}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {linkError ? intro : (
          <>
            {intro}
            {email ? <> to <span className="font-semibold text-foreground">{email}</span></> : null}
            . Open it to finish setting up your account.
          </>
        )}
      </p>
      <Form method="post" className="mt-7 grid gap-4">
        <input type="hidden" name="returnTo" value={returnTo} />
        {email && !linkError ? (
          <input type="hidden" name="email" value={email} />
        ) : (
          <label className="grid min-w-0 gap-1.5 text-secondary-foreground text-[13px] font-medium">
            Email
            <input className={inputClass} name="email" type="email" autoComplete="email" defaultValue={email} required />
          </label>
        )}
        {actionData?.sent && (
          <p role="status" className="rounded-lg bg-muted px-3 py-2 text-sm font-medium text-foreground">
            If that address needs verifying, a new link is on its way.
          </p>
        )}
        {actionData?.error && (
          <p role="alert" className="rounded-lg bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive">{actionData.error}</p>
        )}
        <button
          className={linkError
            ? "h-11 rounded-[10px] bg-primary px-5 text-sm font-semibold text-primary-foreground transition hover:bg-primary-hover disabled:cursor-wait disabled:opacity-60"
            : "h-11 rounded-[10px] border border-border bg-surface px-5 text-sm font-semibold text-foreground transition hover:border-input disabled:cursor-wait disabled:opacity-60"}
          type="submit"
          disabled={busy}
        >
          {busy ? "Sending…" : linkError ? "Send a new link" : "Resend verification email"}
        </button>
      </Form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already verified? <Link className="font-semibold text-primary hover:text-primary-hover" to={`/sign-in?${new URLSearchParams({ returnTo })}`}>Sign in</Link>
      </p>
    </AuthShell>
  );
}
