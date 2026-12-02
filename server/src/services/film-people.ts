import type { AppDatabase } from "../db.js";
import type { FilmPerson } from "../types.js";

export function replaceFilmPeople(db: AppDatabase, filmId: number, people: FilmPerson[]) {
  const replace = db.transaction(() => {
    db.prepare("DELETE FROM film_people WHERE film_id = ?").run(filmId);
    const upsertPerson = db.prepare(`INSERT INTO people (id, name, original_name, profile_path, gender)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        original_name = COALESCE(excluded.original_name, people.original_name),
        profile_path = COALESCE(excluded.profile_path, people.profile_path),
        gender = COALESCE(excluded.gender, people.gender)`);
    const insert = db.prepare(`INSERT OR IGNORE INTO film_people
      (film_id, person_id, role, role_details, position)
      VALUES (?, ?, ?, ?, ?)`);
    for (const [position, person] of people.entries()) {
      upsertPerson.run(person.id, person.name, person.originalName ?? null, person.profilePath ?? null, Number.isInteger(person.gender) && person.gender! >= 0 ? person.gender : null);
      insert.run(filmId, person.id, person.role, person.roleDetails ?? null, position);
    }
  });
  replace();
}

export function updatePersonDetails(db: AppDatabase, person: {
  id: number;
  name?: string;
  original_name?: string;
  profile_path?: string | null;
  gender?: number;
}) {
  const gender = Number.isInteger(person.gender) && person.gender! >= 0 ? person.gender : null;
  db.prepare(`UPDATE people SET
    name = COALESCE(?, name),
    original_name = COALESCE(?, original_name),
    profile_path = COALESCE(?, profile_path),
    gender = COALESCE(?, gender),
    person_details_fetched_at = CURRENT_TIMESTAMP
    WHERE id = ?`).run(person.name ?? null, person.original_name ?? null,
      person.profile_path ? `https://image.tmdb.org/t/p/h632${person.profile_path}` : null,
      gender, person.id);
}
