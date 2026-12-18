import type { Db } from "./client.js";
import type { Room } from "@surveypad/engine";

/** The photos of the sample surveys, with their tags and pins. */
export async function seedSamplePhotos(_db: Pick<Db, "insert">, _jobId: string, _jobNumber: number, _rooms: Room[], _at: Date) {}
