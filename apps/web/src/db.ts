import Dexie, { type Table } from "dexie";
import type { Room } from "@surveypad/engine";

/** A room or a photo saved on this device and not yet accepted by the server. */
export interface QueueItem {
  /** The room's or the photo's own identifier: saving a room again replaces what was waiting. */
  id: string;
  kind: "room" | "photo";
  jobId: string;
  userId: string;
  at: number;
  /** Changes at every save, so a room edited while it is being sent isn't taken for sent. */
  stamp: string;
  state: "pending" | "conflict" | "error";
  message: string;
  room?: Room;
  /** The server version this copy was made from. 0 = the server doesn't know the room yet. */
  version?: number;
  /** What was already sent without an answer: the server may hold it, and that is no conflict. */
  sent?: Room[];
  /** In a conflict, the server's copy, or null when the room was deleted there. */
  current?: { version: number; data: Room } | null;
  photo?: Blob;
  roomId?: string | null;
  caption?: string;
}

class DeviceDb extends Dexie {
  cache!: Table<{ path: string; data: unknown; at: number }, string>;
  queue!: Table<QueueItem, string>;
  constructor() {
    super("surveypad");
    this.version(1).stores({ cache: "path", queue: "id, jobId, userId" });
  }
}
export const db = new DeviceDb();

const OWNER = "surveypad_owner";
export const owner = () => localStorage.getItem(OWNER) ?? "";

/** The copies kept for reading offline belong to one person: someone else signing in never sees them. */
export async function claimDevice(userId: string) {
  if (owner() !== userId) await forgetCopies();
  localStorage.setItem(OWNER, userId);
}

/** Same content whatever order the keys come in: PostgreSQL reorders them. */
const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted)
    : v && typeof v === "object" ? Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)]) : v;
export const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

/** Work not sent yet is never removed here. */
export const forgetCopies = () => db.cache.clear().catch(() => undefined);
