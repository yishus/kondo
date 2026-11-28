-- Sign-up now requires email verification before a session is created.
-- Accounts created before this change never received a verification email,
-- so treat them as verified to keep them able to sign in.
UPDATE user SET email_verified = 1 WHERE email_verified = 0;
