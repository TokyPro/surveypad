import { useSyncExternalStore } from "react";
import { db } from "./db";

const TOKEN_KEY = "surveypad_token";

/** Fired when the server no longer accepts the session. */
export const SIGNED_OUT = "surveypad:signed-out";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (token: string | null) => (token ? localStorage.setItem(TOKEN_KEY, token) : localStorage.removeItem(TOKEN_KEY));

// What the last request says about the network: navigator.onLine stays true on a Wi-Fi that leads nowhere.
let reachable = navigator.onLine;
const listeners = new Set<() => void>();
function setReachable(v: boolean) {
  if (v === reachable) return;
  reachable = v;
  for (const l of listeners) l();
}
export const isReachable = () => reachable;
export const onReachable = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useReachable = () => useSyncExternalStore(onReachable, isReachable);

interface Options { method?: string; body?: unknown; /** Read from the server or fail. */ fresh?: boolean; /** Milliseconds before giving up. */ timeout?: number }

async function request(path: string, { method = "GET", body, timeout }: Options): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const token = getToken(), form = body instanceof FormData;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined && !form) headers["Content-Type"] = "application/json";
  const offline = () => {
    setReachable(false);
    return new ApiError(0, "offline", "The server can't be reached: check the connection, then try again.");
  };
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method, headers, credentials: "include",
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout ?? (form ? 120_000 : 20_000)),
    });
  } catch {
    throw offline();
  }
  // The API always answers errors in JSON: anything else comes from a proxy in front of a server that is down.
  if (res.status >= 500 && !res.headers.get("content-type")?.includes("json")) throw offline();
  setReachable(true);
  if (!res.ok) {
    const e = (await res.json().catch(() => null))?.error ?? {};
    if (res.status === 401 && !path.startsWith("/auth/login") && token === getToken()) {
      setToken(null);
      dispatchEvent(new Event(SIGNED_OUT));
    }
    throw new ApiError(res.status, e.code ?? "error", e.message ?? `Request failed (${res.status})`, e.details);
  }
  return res;
}

/** Everything read is kept on the device, and read back from there when the server can't be reached. */
export async function api<T>(path: string, options: Options = {}): Promise<T> {
  const read = (options.method ?? "GET") === "GET" && !options.fresh;
  try {
    const text = await (await request(path, options)).text();
    const data = (text ? JSON.parse(text) : null) as T;
    if (read) await db.cache.put({ path, data, at: Date.now() }).catch(() => undefined);
    return data;
  } catch (err) {
    if (read && err instanceof ApiError && err.status === 0) {
      const copy = await db.cache.get(path).catch(() => undefined);
      if (copy) return copy.data as T;
    }
    throw err;
  }
}

/** Saves a document produced by the server under the name the server gives it. */
export async function download(path: string): Promise<string> {
  const res = await request(path, {});
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "document";
  const url = URL.createObjectURL(await res.blob()), a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return name;
}
