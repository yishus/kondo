import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { APIError, betterAuth } from "better-auth";

import type { Database } from "./db.server";
import * as schema from "./db/schema";

export const CLOSED_BETA_ERROR =
  "Kondo is currently in closed beta. This email is not on the allowlist.";

export function parseAllowedEmails(value: string) {
  return [
    ...new Set(
      value
        .split(/[\n,]/)
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}

export const EMAIL_VERIFICATION_EXPIRES_IN = 24 * 60 * 60;

type AuthEmailUser = { name: string; email: string };

export function createAuth(
  db: Database,
  options: {
    secret: string;
    baseURL?: string;
    allowedEmails: readonly string[];
    sendVerificationEmail: (data: {
      user: AuthEmailUser;
      url: string;
    }) => Promise<void>;
    sendExistingAccountEmail: (
      data: { user: AuthEmailUser },
      request?: Request,
    ) => Promise<void>;
  },
) {
  const allowedEmails = new Set(
    options.allowedEmails.map((email) => email.trim().toLowerCase()),
  );

  return betterAuth({
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema,
    }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      onExistingUserSignUp: options.sendExistingAccountEmail,
    },
    emailVerification: {
      sendVerificationEmail: options.sendVerificationEmail,
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: EMAIL_VERIFICATION_EXPIRES_IN,
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: {
        "/sign-up/email": {
          window: 10 * 60,
          max: 5,
        },
        "/send-verification-email": {
          window: 10 * 60,
          max: 3,
        },
      },
    },
    advanced: {
      database: { joins: true },
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip"],
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (newUser) => {
            if (!allowedEmails.has(newUser.email.trim().toLowerCase())) {
              // Not FORBIDDEN: with requireEmailVerification, better-auth turns
              // a 403 here into a fake "check your inbox" success.
              throw new APIError("BAD_REQUEST", {
                code: "EMAIL_NOT_ALLOWLISTED",
                message: CLOSED_BETA_ERROR,
              });
            }
          },
        },
      },
    },
    secret: options.secret,
    ...(options.baseURL ? { baseURL: options.baseURL } : {}),
  });
}
