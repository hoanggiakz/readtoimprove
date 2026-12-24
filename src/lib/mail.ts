import nodemailer from "nodemailer";

/**
 * Sends email over SMTP (Gmail with an app password, Brevo, Zoho, or any other
 * SMTP service). Nothing is sent until SMTP_HOST, SMTP_USER and SMTP_PASS are set.
 */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
}

function smtpConfig(): SmtpConfig | null {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (!host || !user || !pass) return null;
  const port = Number(process.env.SMTP_PORT?.trim() || 587);
  return {
    host,
    port: Number.isInteger(port) && port > 0 ? port : 587,
    user,
    pass,
    from: process.env.MAIL_FROM?.trim() || `ReadToImprove <${user}>`,
  };
}

export function isMailConfigured(): boolean {
  return smtpConfig() !== null;
}

/** Sends one message; throws when SMTP is not configured or the server refuses it. */
export async function sendMail(message: MailMessage): Promise<void> {
  const config = smtpConfig();
  if (!config) throw new Error("SMTP is not configured");
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    // Port 465 speaks TLS from the start; others (587) upgrade with STARTTLS.
    secure: config.port === 465,
    requireTLS: config.port !== 465,
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  await transport.sendMail({ from: config.from, ...message });
}
