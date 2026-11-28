import { handleAuthRequest } from "./auth.server";

export { safeReturnTo } from "./return-to";

export function runAuthEndpoint(
  request: Request,
  path: string,
  body?: Record<string, unknown>,
  extraHeaders?: HeadersInit,
) {
  const headers = new Headers(request.headers);
  headers.set("Content-Type", "application/json");
  headers.delete("Content-Length");
  for (const [name, value] of new Headers(extraHeaders)) {
    headers.set(name, value);
  }

  return handleAuthRequest(
    new Request(new URL(`/api/auth/${path}`, request.url), {
      method: "POST",
      headers,
      body: JSON.stringify(body ?? {}),
    }),
  );
}

export async function authErrorCode(response: Response) {
  try {
    const payload = (await response.clone().json()) as { code?: unknown };
    return typeof payload.code === "string" ? payload.code : undefined;
  } catch {
    return undefined;
  }
}

/** Where a verification link lands; the page handles both success and errors. */
export function verifyEmailCallbackURL(returnTo: string) {
  return `/verify-email?${new URLSearchParams({ returnTo })}`;
}

export function verifyEmailPage(params: {
  email: string;
  returnTo: string;
  reason?: "signup" | "signin";
}) {
  const query = new URLSearchParams({
    email: params.email,
    returnTo: params.returnTo,
  });
  if (params.reason) query.set("reason", params.reason);
  return `/verify-email?${query}`;
}

export async function authError(response: Response, fallback: string) {
  try {
    const payload = (await response.json()) as {
      code?: unknown;
      message?: unknown;
    };
    if (
      payload.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" ||
      payload.code === "USER_ALREADY_EXISTS"
    ) {
      return "An account already exists for this email. Sign in instead.";
    }
    return typeof payload.message === "string" ? payload.message : fallback;
  } catch {
    return fallback;
  }
}
