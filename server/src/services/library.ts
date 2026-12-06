import type { AppDatabase } from "../db.js";
import type { FilmRow, PersonRole, PersonSummary, VoteRow } from "../types.js";
import { parseJson, PERSON_ROLES } from "../types.js";
import { normalizeGenres } from "./genres.js";

// TMDB lists the two leads of Crimea (2017) out of order. Keep the rest of
// its cast in TMDB order after these verified leads.
const featuredActorOverrides = new Map<number, number[]>([
  [469114, [1257180, 1899842]], // Roman Kurtsyn, Evgeniya Lapova
]);

export class LibraryService {
  constructor(private readonly db: AppDatabase) {}

  private votes(userId: string): VoteRow[] {
    return this.db.prepare(`
      SELECT f.*, r.value, r.rated_at, r.watched_at,
        CASE
          WHEN date_override.rated_at IS NOT NULL
            AND (
              COALESCE(r.watched_at, r.rated_at) IS NULL
              OR date_override.rated_at < COALESCE(r.watched_at, r.rated_at)
            )
            THEN date_override.rated_at
          ELSE COALESCE(r.watched_at, r.rated_at)
        END AS effective_date
      FROM ratings r
      JOIN films f ON f.id = r.film_id
      LEFT JOIN rating_date_overrides date_override
        ON date_override.user_id = r.user_id AND date_override.film_id = r.film_id
      WHERE r.user_id = ?
      ORDER BY effective_date ASC, f.id ASC
    `).all(userId) as VoteRow[];
  }

  getRatings(userId: string) {
    return this.votes(userId).map(row => ({
      filmId: row.id, title: row.title, year: row.year, value: row.value,
      effectiveDate: row.effective_date, posterBaseUrl: row.poster_base_url,
      letterboxdUri: row.letterboxd_uri,
    }));
  }

  getFilm(id: number) {
    const row = this.db.prepare("SELECT * FROM films WHERE id = ?").get(id) as FilmRow | undefined;
    if (!row) return null;
    return this.formatFilm(row);
  }

  private formatFilm(row: FilmRow) {
    const credits = this.db.prepare(`SELECT p.id, p.name, p.original_name AS originalName,
        p.profile_path AS profilePath, fp.role_details AS roleDetails, fp.role
      FROM film_people fp JOIN people p ON p.id = fp.person_id
      WHERE fp.film_id = ?
      ORDER BY fp.position, p.id`).all(row.id) as Array<PersonSummary & { role: PersonRole }>;
    return {
      id: row.id,
      tmdbId: row.tmdb_id,
      title: row.title,
      year: row.year,
      letterboxdUri: row.letterboxd_uri,
      posterBaseUrl: row.poster_base_url,
      countries: normalizeCountries(parseJson<string[]>(row.countries_json)),
      genres: normalizeGenres(parseJson<string[]>(row.genres_json)),
      actors: featuredActors(credits.filter((person) => person.role === "actor"), row.tmdb_id),
      directors: credits.filter((person) => person.role === "director"),
      writers: credits.filter((person) => person.role === "writer"),
      cinematographers: credits.filter((person) => person.role === "cinematographer"),
      composers: credits.filter((person) => person.role === "composer"),
    };
  }

  getPeople(userId: string, role: PersonRole) {
    const films = this.votes(userId);
    const people = new Map<number, PersonSummary & { films: number[]; values: number[] }>();
    const filmPeopleRows = this.db.prepare(`SELECT fp.film_id AS filmId,
        p.id, p.name, p.original_name AS originalName, p.gender,
        p.profile_path AS profilePath, fp.role_details AS roleDetails
      FROM film_people fp JOIN people p ON p.id = fp.person_id
      WHERE fp.role = ? AND fp.film_id IN (SELECT film_id FROM ratings WHERE user_id = ?)
      ORDER BY fp.film_id, fp.position, p.id`).all(role, userId) as Array<
        PersonSummary & { filmId: number }
      >;
    const peopleByFilm = new Map<number, PersonSummary[]>();
    for (const person of filmPeopleRows) {
      const { filmId, ...summary } = person;
      const list = peopleByFilm.get(filmId) ?? [];
      list.push(summary);
      peopleByFilm.set(filmId, list);
    }
    const eligibleActorIds = role === "actor"
      ? new Set(films.flatMap((film) => {
          const cast = peopleByFilm.get(film.id) ?? [];
          return featuredActors(cast, film.tmdb_id)
            .map((person) => person.id);
        }))
      : null;
    for (const film of films) {
      const stored = peopleByFilm.get(film.id) ?? [];
      const list = role === "actor"
        ? stored.filter((person) => eligibleActorIds!.has(person.id))
        : stored;
      // TMDB may list the same actor more than once when they play multiple
      // characters. A rated film should contribute only once to a person's
      // filmography and average rating.
      const seenPeople = new Set<number>();
      for (const person of list) {
        if (seenPeople.has(person.id)) continue;
        seenPeople.add(person.id);
        const current = people.get(person.id) ?? { ...person, films: [], values: [] };
        current.films.push(film.id);
        current.values.push(film.value);
        people.set(person.id, current);
      }
    }
    return [...people.values()].map(({ values, profilePath, ...person }) => ({
      ...person,
      averageVote: average(values),
      photo: profilePath ?? null,
    }));
  }

  getPerson(userId: string, id: number, role: PersonRole) {
      const credits = this.db.prepare(`SELECT p.id, p.name, p.original_name AS originalName, p.gender,
        p.profile_path AS profilePath, fp.role_details AS roleDetails,
        fp.film_id AS filmId, r.value
      FROM film_people fp
      JOIN people p ON p.id = fp.person_id
      JOIN ratings r ON r.film_id = fp.film_id
      WHERE r.user_id = ? AND fp.person_id = ? AND fp.role = ?
      ORDER BY fp.film_id`).all(userId, id, role) as Array<
        PersonSummary & { filmId: number; value: number }
      >;
    const first = credits[0];
    if (!first) return null;
    const uniqueCredits = [...new Map(credits.map((credit) => [credit.filmId, credit])).values()];
    const { profilePath, filmId: _filmId, value: _value, ...person } = first;
    return {
      ...person,
      films: uniqueCredits.map((credit) => credit.filmId),
      averageVote: average(uniqueCredits.map((credit) => credit.value)),
      photo: profilePath ?? null,
    };
  }

  getPersonRoles(userId: string, id: number): PersonRole[] {
    const rows = this.db.prepare(`SELECT DISTINCT fp.role
      FROM film_people fp JOIN ratings r ON r.film_id = fp.film_id
      WHERE r.user_id = ? AND fp.person_id = ?`).all(userId, id) as Array<{ role: PersonRole }>;
    const available = new Set(rows.map((row) => row.role));
    return PERSON_ROLES.filter((role) => available.has(role));
  }

  getAttributes(userId: string, field: "countries_json" | "genres_json") {
    const items = new Map<string, { films: number[]; values: number[] }>();
    for (const film of this.votes(userId)) {
      const names = parseJson<string[]>(film[field]);
      const normalizedNames = field === "genres_json" ? normalizeGenres(names) : normalizeCountries(names);
      for (const name of normalizedNames) {
        const item = items.get(name) ?? { films: [], values: [] };
        item.films.push(film.id);
        item.values.push(film.value);
        items.set(name, item);
      }
    }
    return [...items.entries()].map(([name, item]) => ({
      name,
      films: item.films,
      averageVote: average(item.values),
    }));
  }

}

function average(values: number[]) {
  if (!values.length) return 0;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 100) / 100;
}

function normalizeCountries(countries: string[]) {
  return countries.map((country) =>
    country.trim().toLocaleLowerCase() === "hong kong sar china" ? "Hong Kong" : country
  );
}

function featuredActors<T extends { id: number }>(actors: T[], tmdbId: number | null): T[] {
  const priority = featuredActorOverrides.get(tmdbId ?? -1);
  if (!priority) return actors.slice(0, 5);
  return [...actors].sort((a, b) => {
    const left = priority.indexOf(a.id);
    const right = priority.indexOf(b.id);
    return (left < 0 ? priority.length : left) - (right < 0 ? priority.length : right);
  }).slice(0, 5);
}
