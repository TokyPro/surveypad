import { useEffect, useState } from "react";
import { QueryClient } from "@tanstack/react-query";
import { liveQuery } from "dexie";
import type { Room } from "@surveypad/engine";
import { api, ApiError, getToken, isReachable, onReachable } from "./api";
import { db, owner, same, type QueueItem } from "./db";
import type { JobDetail, JobSummary, VersionedRoom } from "./types";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000, refetchOnWindowFocus: false,
      // Without a network the query still runs: it answers from the copy kept on the device.
      networkMode: "always",
      retry: (n, err) => n < 1 && !(err instanceof ApiError && err.status < 500),
    },
    mutations: { networkMode: "always" },
  },
});

/** Versions reached by this device's own changes, for a room still being edited while its last save was sent. */
const advanced = new Map<string, { from: number; to: number }>();

/** Counts what this device got accepted on each job. */
const accepted = new Map<string, number>();

/** Reads a job again when a change of ours was accepted while the answer was on its way: that answer is out of date. */
export async function loadJob(jobId: string): Promise<JobDetail> {
  for (let tries = 0; ; tries++) {
    const before = accepted.get(jobId), job = await api<JobDetail>(`/jobs/${jobId}`);
    if (accepted.get(jobId) === before || tries === 5) return job;
  }
}

async function patchJob(jobId: string, change: (j: JobDetail) => JobDetail) {
  accepted.set(jobId, (accepted.get(jobId) ?? 0) + 1);
  queryClient.setQueryData<JobDetail>(["job", jobId], (j) => j && change(j));
  await db.cache.where("path").equals(`/jobs/${jobId}`).modify((c) => { c.data = change(c.data as JobDetail); });
}

const putRoom = (jobId: string, room: VersionedRoom) =>
  patchJob(jobId, (j) => ({ ...j, rooms: j.rooms.some((r) => r.id === room.id) ? j.rooms.map((r) => (r.id === room.id ? room : r)) : [...j.rooms, room] }));

// ---- saving on the device ----

/** Asks the browser not to clear unsent work when the device runs out of space. */
const keepStorage = () => void navigator.storage?.persist?.().catch(() => undefined);

/** `version` is the server version the edited copy came from. */
export async function saveRoom(jobId: string, room: Room, version: number) {
  await db.transaction("rw", db.queue, async () => {
    const old = await db.queue.get(room.id), own = advanced.get(room.id);
    await db.queue.put({
      id: room.id, kind: "room", jobId, userId: owner(), at: old?.at ?? Date.now(), stamp: crypto.randomUUID(), room,
      sent: old?.sent,
      version: old?.version ?? (own?.from === version ? own.to : version),
      ...(old?.state === "conflict" ? { state: "conflict", message: old.message, current: old.current } : { state: "pending", message: "" }),
    });
  });
  keepStorage();
  void sync();
}

const LONGEST_SIDE = 2000;
/** A smaller JPEG: quicker on a poor signal, and without the location stored in the original. */
async function shrink(file: File): Promise<Blob> {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, LONGEST_SIDE / Math.max(image.width, image.height)), canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("no image"))), "image/jpeg", 0.82));
}

export async function addPhoto(jobId: string, roomId: string | null, file: File, caption: string) {
  const photo = await shrink(file);
  await db.queue.add({
    id: crypto.randomUUID(), kind: "photo", jobId, userId: owner(), at: Date.now(), stamp: crypto.randomUUID(), state: "pending", message: "",
    photo, roomId, caption,
  });
  keepStorage();
  void sync();
}

export const discard = (id: string) => db.queue.delete(id);

/** Forgets a deleted room and the photos still waiting for it. */
export async function discardRoom(jobId: string, roomId: string) {
  await db.queue.where("jobId").equals(jobId).filter((q) => q.id === roomId || q.roomId === roomId).delete();
}

export async function retry(id: string) {
  await db.queue.update(id, { state: "pending", message: "" });
  void sync();
}

/** The conflict was shown and this device's copy wins: it is sent as a change to the version now on the server. */
export async function keepMine(item: QueueItem) {
  await db.queue.update(item.id, { version: item.current?.version ?? 0, current: undefined, state: "pending", message: "" });
  void sync();
}

export async function takeServer(item: QueueItem) {
  if (item.current) {
    await putRoom(item.jobId, { ...item.current.data, id: item.id, version: item.current.version });
    await db.queue.delete(item.id);
  } else await discardRoom(item.jobId, item.id);
  void queryClient.invalidateQueries({ queryKey: ["job", item.jobId] });
}

// ---- sending ----

async function sendRoom(item: QueueItem) {
  await db.queue.update(item.id, { sent: [...(item.sent ?? []), item.room!].slice(-5) });
  const res = await api<{ room: Room; version: number }>(`/jobs/${item.jobId}/rooms/${item.id}`, { method: "PUT", body: { data: item.room, version: item.version } });
  advanced.set(item.id, { from: item.version!, to: res.version });
  await putRoom(item.jobId, { ...res.room, version: res.version });
  await db.transaction("rw", db.queue, async () => {
    const now = await db.queue.get(item.id);
    if (now?.stamp === item.stamp) await db.queue.delete(item.id);
    else if (now) await db.queue.update(item.id, { version: res.version, sent: undefined });
  });
}

async function sendPhoto(item: QueueItem) {
  const body = new FormData(), query = new URLSearchParams({ caption: item.caption ?? "" });
  if (item.roomId) query.set("roomId", item.roomId);
  body.append("file", item.photo!, "photo.jpg");
  await api(`/jobs/${item.jobId}/photos/${item.id}?${query}`, { method: "PUT", body });
  const photo = { id: item.id, roomId: item.roomId ?? null, kind: "photo", meta: {}, caption: item.caption ?? "", createdByName: "", createdAt: new Date(item.at).toISOString() };
  await patchJob(item.jobId, (j) => ({ ...j, photos: [...j.photos.filter((p) => p.id !== item.id), photo] }));
  await db.queue.delete(item.id);
}

async function sendAll() {
  const waiting = (await db.queue.where("userId").equals(owner()).toArray())
    .filter((q) => q.state === "pending").sort((a, b) => Number(a.kind === "photo") - Number(b.kind === "photo") || a.at - b.at);
  const jobs = new Set<string>(), user = owner();
  try {
    for (const { id } of waiting) {
      // Someone else may have signed in since the last item left.
      if (!getToken() || owner() !== user) return;
      const item = await db.queue.get(id);
      if (!item || item.state !== "pending") continue;
      // A photo waits for its room: the server has to know the room first.
      if (item.roomId && (await db.queue.get(item.roomId))) continue;
      try {
        await (item.kind === "room" ? sendRoom(item) : sendPhoto(item));
        jobs.add(item.jobId);
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        if (err.status === 0 || err.status === 401) return;
        if (err.status >= 500 || err.status === 429 || err.code === "version_busy") continue;
        const gone = item.kind === "room" && err.status === 404 && item.version! > 0;
        const current = err.code === "version_conflict" ? (err.details as { current: QueueItem["current"] }).current : null;
        const latest = await db.queue.get(id);
        if (current && latest?.sent?.some((r) => same(r, current.data))) {
          // Our own earlier save had arrived, only its answer was lost: the newer one goes on top of it.
          await db.queue.update(id, { version: current.version, sent: undefined });
          again = true;
          continue;
        }
        await db.queue.update(id, current || gone ? { state: "conflict", message: err.message, current } : { state: "error", message: err.message });
      }
    }
  } finally {
    for (const id of jobs) void queryClient.invalidateQueries({ queryKey: ["job", id] });
    if (jobs.size) void queryClient.invalidateQueries({ queryKey: ["jobs"] });
  }
}

let running: Promise<void> | null = null, again = false;
export function sync(): Promise<void> {
  if (running) { again = true; return running; }
  running = sendAll().catch((err) => console.error("sync failed", err)).finally(() => {
    running = null;
    if (again) { again = false; void sync(); }
  });
  return running;
}

/** Resolves once nothing is on its way to the server. */
export const settled = () => running ?? Promise.resolve();

export function startSync() {
  const wake = async () => {
    if (!getToken()) return;
    if (!isReachable()) await api("/health", { fresh: true }).catch(() => undefined);
    if (isReachable()) await sync();
  };
  onReachable(() => { if (isReachable()) { void queryClient.invalidateQueries(); void sync(); } });
  addEventListener("online", wake);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void wake(); });
  setInterval(wake, 10_000);
  void wake();
}

const FRESH_FOR = 10 * 60_000, MOST_JOBS = 40;
/** Copies a surveyor's open jobs and the prices to the device before they leave for site. */
export async function prepareOffline(jobs: JobSummary[]) {
  try {
    const { books } = await api<{ books: { id: string; status: string }[] }>("/rate-books");
    const active = books.find((b) => b.status === "active");
    const paths = ["/settings", "/templates", "/products", ...(active ? [`/rate-books/${active.id}`] : [])];
    const open = jobs.filter((j) => !["accepted", "closed", "cancelled"].includes(j.status)).slice(0, MOST_JOBS);
    for (const path of [...paths, ...open.map((j) => `/jobs/${j.id}`)]) {
      if (!isReachable() || !getToken()) return;
      const copy = await db.cache.get(path), job = open.find((j) => path === `/jobs/${j.id}`);
      if (copy && Date.now() - copy.at < FRESH_FOR && (!job || new Date(job.updatedAt).getTime() < copy.at)) continue;
      await (job ? loadJob(job.id) : api(path));
    }
  } catch { /* Getting ready is a bonus: pages read what they need by themselves. */ }
}

/** Work waiting on this device for the signed-in person, for one job or for all. */
export function useQueue(jobId?: string): QueueItem[] {
  const [items, setItems] = useState<QueueItem[]>([]);
  useEffect(() => {
    const sub = liveQuery(() => db.queue.where("userId").equals(owner()).filter((q) => !jobId || q.jobId === jobId).sortBy("at"))
      .subscribe({ next: setItems, error: (err) => console.error("the device storage can't be read", err) });
    return () => sub.unsubscribe();
  }, [jobId]);
  return items;
}

/** The rooms as this person left them: what waits on the device wins over what the server last said. */
export function mergeRooms(server: VersionedRoom[], queue: QueueItem[]): VersionedRoom[] {
  const mine = new Map(queue.filter((q) => q.kind === "room").map((q) => [q.id, { ...q.room!, version: q.version! }]));
  return [...server.map((r) => mine.get(r.id) ?? r), ...[...mine.values()].filter((r) => !server.some((s) => s.id === r.id))];
}
