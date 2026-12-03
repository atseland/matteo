import nodemailer, { type Transporter } from "nodemailer";

/** Mail can't be sent because the server has no SMTP server configured (production only). */
export class MailNotConfiguredError extends Error {
  constructor() {
    super("SMTP_URL is not set, so no mail can be sent");
    this.name = "MailNotConfiguredError";
  }
}

/**
 * The SMTP server to send through. In development it defaults to Mailpit from docker-compose.yml (web UI on
 * http://localhost:8025). In production there is no default: localhost:1025 inside the app's container leads
 * nowhere, so without SMTP_URL nothing is sent. undefined means "not configured".
 */
export function smtpUrl(): string | undefined {
  const configured = process.env.SMTP_URL?.trim();
  if (configured) return configured;
  return process.env.NODE_ENV === "production" ? undefined : "smtp://localhost:1025";
}

let transporter: Transporter | undefined;
let transporterUrl: string | undefined;

function getTransporter(url: string): Transporter {
  if (!transporter || transporterUrl !== url) {
    transporter = nodemailer.createTransport(url);
    transporterUrl = url;
  }
  return transporter;
}

/** Sends a mail, or throws MailNotConfiguredError (after logging why) when the server has no SMTP_URL. */
export async function sendMail(message: {
  to: string;
  subject: string;
  text: string;
}): Promise<void> {
  const url = smtpUrl();
  if (!url) {
    console.error("[mail] OPERATIONS: SMTP_URL is not set in production, so a mail was not sent (password reset or e-mail verification)");
    throw new MailNotConfiguredError();
  }
  await getTransporter(url).sendMail({
    from: process.env.MAIL_FROM ?? "Matteo <no-reply@localhost>",
    ...message,
  });
}
