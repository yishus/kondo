import type { OutgoingEmail } from "./email.server";

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function layout(paragraphs: string[], action: { label: string; url: string }) {
  const url = escapeHtml(action.url);
  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f6f6f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1f1f1f;">
    <div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px;">
      <p style="margin:0 0 24px;font-size:18px;font-weight:600;">Kondo</p>
      ${paragraphs.map((text) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.5;">${text}</p>`).join("\n      ")}
      <p style="margin:24px 0;">
        <a href="${url}" style="display:inline-block;padding:12px 20px;border-radius:10px;background:#1f1f1f;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;">${escapeHtml(action.label)}</a>
      </p>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#6b6b6b;">Or paste this link into your browser:<br><a href="${url}" style="color:#6b6b6b;word-break:break-all;">${url}</a></p>
    </div>
  </body>
</html>`;
}

export function verificationEmail({
  name,
  email,
  url,
}: {
  name: string;
  email: string;
  url: string;
}): OutgoingEmail {
  const greeting = name.trim() ? `Hi ${name.trim()},` : "Hi,";
  return {
    to: email,
    subject: "Verify your email for Kondo",
    text: `${greeting}\n\nConfirm your email address to finish creating your Kondo account:\n\n${url}\n\nThis link expires in 24 hours. If you didn't create an account, you can ignore this email.\n`,
    html: layout(
      [
        escapeHtml(greeting),
        "Confirm your email address to finish creating your Kondo account.",
        "This link expires in 24 hours. If you didn't create an account, you can ignore this email.",
      ],
      { label: "Verify email", url },
    ),
  };
}

export function existingAccountEmail({
  name,
  email,
  signInUrl,
}: {
  name: string;
  email: string;
  signInUrl: string;
}): OutgoingEmail {
  const greeting = name.trim() ? `Hi ${name.trim()},` : "Hi,";
  return {
    to: email,
    subject: "You already have a Kondo account",
    text: `${greeting}\n\nSomeone tried to create a Kondo account with this email, but you already have one. Sign in here:\n\n${signInUrl}\n\nIf this wasn't you, you can ignore this email.\n`,
    html: layout(
      [
        escapeHtml(greeting),
        "Someone tried to create a Kondo account with this email, but you already have one.",
        "If this wasn't you, you can ignore this email.",
      ],
      { label: "Sign in", url: signInUrl },
    ),
  };
}
