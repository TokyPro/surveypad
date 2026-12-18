import nodemailer from "nodemailer";
import type { Db } from "../db/client.js";
import type { Storage } from "./storage.js";

export interface MailMessage {
  to: string;
  subject: string;
  body: string;
  replyTo?: string;
  attachments?: { filename: string; content: Buffer }[];
}

export interface Mailer {
  send(message: MailMessage): Promise<{ provider: string; messageId: string }>;
}

/** Without a mail server nothing leaves the machine: messages are only recorded, and the app says so. */
export const devMailer: Mailer = {
  async send() {
    return { provider: "dev-outbox", messageId: crypto.randomUUID() };
  },
};

/** Any SMTP server, Microsoft 365 included. Microsoft Graph can be added as another Mailer. */
export function smtpMailer(url: string, from: string): Mailer {
  const transport = nodemailer.createTransport({ url, connectionTimeout: 10_000, socketTimeout: 20_000 });
  return {
    async send(m) {
      const r = await transport.sendMail({ from, to: m.to, replyTo: m.replyTo, subject: m.subject, text: m.body, attachments: m.attachments });
      return { provider: "smtp", messageId: r.messageId };
    },
  };
}

export interface Deps {
  db: Db;
  secret: string;
  mailer: Mailer;
  storage: Storage;
  now: () => Date;
}
