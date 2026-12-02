import { createDatabase } from "../db.js";
import { TmdbClient } from "../services/tmdb.js";
import { updatePersonDetails } from "../services/film-people.js";

const db = createDatabase();
const tmdb = new TmdbClient();

if (!tmdb.enabled) {
  db.close();
  throw new Error("TMDB_API_KEY is required to clarify person metadata");
}

const people = db.prepare(`SELECT id FROM people
  WHERE gender IS NULL AND person_details_fetched_at IS NULL ORDER BY id`).all() as Array<{ id: number }>;
let nextIndex = 0;
let refreshed = 0;
let failed = 0;

async function worker() {
  while (nextIndex < people.length) {
    const { id } = people[nextIndex++]!;
    try {
      updatePersonDetails(db, await tmdb.getPerson(id));
      refreshed++;
    } catch (error) {
      failed++;
      console.warn(`Could not fetch TMDB person ${id}: ${error instanceof Error ? error.message : error}`);
    }
    console.log(`[${refreshed + failed}/${people.length}] ${refreshed} updated, ${failed} failed`);
  }
}

try {
  await Promise.all(Array.from({ length: Math.min(6, people.length) }, worker));
  console.log(`Clarified ${refreshed} of ${people.length} people; ${failed} failed`);
} finally {
  db.close();
}
