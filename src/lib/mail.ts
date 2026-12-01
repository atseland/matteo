import nodemailer, { type Transporter } from "nodemailer";

let transporter: Transporter | undefined;

function getTransporter(): Transporter {
  // Defaults to Mailpit from docker-compose.yml (web UI on http://localhost:8025).
  transporter ??= nodemailer.createTransport(
    process.env.SMTP_URL ?? "smtp://localhost:1025"
  );
  return transporter;
}

export async function sendMail(message: {
  to: string;
  subject: string;
  text: string;
}): Promise<void> {
  await getTransporter().sendMail({
    from: process.env.MAIL_FROM ?? "Mattelæreren <no-reply@localhost>",
    ...message,
  });
}
