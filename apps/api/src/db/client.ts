import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

export const DEFAULT_DATABASE_URL = "postgres://postgres:admin@127.0.0.1:5432/surveypad";

export function databaseUrl(): string {
  // Netlify DB (Neon) provides NETLIFY_DATABASE_URL.
  return process.env.DATABASE_URL ?? process.env.NETLIFY_DATABASE_URL ?? DEFAULT_DATABASE_URL;
}

export function createDb(url: string = databaseUrl(), max = 10) {
  const pool = new pg.Pool({ connectionString: url, max });
  const db = drizzle(pool, { schema });
  return { db, pool };
}

export type Db = ReturnType<typeof createDb>["db"];
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
