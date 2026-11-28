import { env } from "cloudflare:workers";

type EmailEnvironment = typeof env & {
  EMAIL?: SendEmail;
  EMAIL_FROM?: string;
};

export type OutgoingEmail = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

/**
 * Send a transactional email through the Cloudflare Email Service binding.
 * In local development without a binding, the message is logged instead so
 * verification links can be copied from the terminal.
 */
export async function sendEmail(message: OutgoingEmail) {
  const emailEnv = env as EmailEnvironment;
  const from = emailEnv.EMAIL_FROM?.trim();

  if (!emailEnv.EMAIL || !from) {
    if (import.meta.env.DEV) {
      console.info(
        `[email] No EMAIL binding or EMAIL_FROM configured; logging instead.\nTo: ${message.to}\nSubject: ${message.subject}\n\n${message.text}`,
      );
      return;
    }
    throw new Error(
      "Email sending is not configured. Add a send_email binding named EMAIL and set EMAIL_FROM.",
    );
  }

  await emailEnv.EMAIL.send({
    from: { name: "Kondo", email: from },
    to: message.to,
    subject: message.subject,
    text: message.text,
    html: message.html,
  });
}
