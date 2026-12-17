import type { Db } from "../db/client.js";

export interface MailMessage {
  to: string;
  subject: string;
  body: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<{ provider: string; messageId: string }>;
}

/** Until Microsoft Graph is connected, messages are only recorded (the outbox row is written by the caller). */
export const devMailer: Mailer = {
  async send() {
    return { provider: "dev-outbox", messageId: crypto.randomUUID() };
  },
};

export interface Deps {
  db: Db;
  secret: string;
  mailer: Mailer;
  now: () => Date;
}
