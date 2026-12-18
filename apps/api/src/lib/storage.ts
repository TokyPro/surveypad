import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getStore } from "@netlify/blobs";

/** Files on disk locally, Netlify Blobs when hosted on Netlify. */
export interface Storage {
  put(folder: string, ext: string, data: Buffer): Promise<string>;
  get(key: string): Promise<Buffer>;
  drop(key: string): Promise<void>;
}

const DEFAULT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../.data/files");

/** Keys are made here, never from the name of an uploaded file. */
export function diskStorage(root = process.env.FILES_DIR ?? DEFAULT_DIR): Storage {
  return {
    async put(folder, ext, data) {
      const key = `${folder}/${randomUUID()}.${ext}`, target = path.join(root, key);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(`${target}.part`, data);
      await rename(`${target}.part`, target);
      return key;
    },
    get: (key) => readFile(path.join(root, key)),
    drop: (key) => rm(path.join(root, key), { force: true }),
  };
}

/** Netlify Blobs: used by the Netlify function, where the disk does not outlive a request. Strong reads, so a photo shows as soon as it is sent. */
export function blobStorage(name = "surveypad-files"): Storage {
  // Opened on first use: Netlify sets up the Blobs context for the request.
  let opened: ReturnType<typeof getStore> | undefined;
  const store = () => (opened ??= getStore({ name, consistency: "strong" }));
  return {
    async put(folder, ext, data) {
      const key = `${folder}/${randomUUID()}.${ext}`;
      await store().set(key, new Uint8Array(data).buffer);
      return key;
    },
    async get(key) {
      const data = await store().get(key, { type: "arrayBuffer" });
      if (!data) throw Object.assign(new Error(`File not found: ${key}`), { code: "ENOENT" });
      return Buffer.from(data);
    },
    drop: (key) => store().delete(key),
  };
}

/** The type comes from the content: what the browser says about an upload isn't trusted. */
export function imageType(b: Buffer): { mime: string; ext: string } | null {
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { mime: "image/jpeg", ext: "jpg" };
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: "image/png", ext: "png" };
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return { mime: "image/webp", ext: "webp" };
  return null;
}
