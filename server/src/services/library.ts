import type { AppDatabase } from "../db.js";
import type { FilmRow, PersonRole, PersonSummary, VoteRow } from "../types.js";
import { parseJson, PERSON_ROLES } from "../types.js";
import { normalizeGenres } from "./genres.js";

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

  getVotes(userId: string) {
    return this.votes(userId).map((row, num) => ({
      num,
      value: row.value,
      alt: `${row.title} (${row.year})`,
      url: `/film/${row.id}/`,
      time: this.legacyDate(row.effective_date),
      letterboxdUri: row.letterboxd_uri,
      tmdbId: row.tmdb_id,
    }));
  }

  getFilm(id: number) {
    const row = this.db.prepare("SELECT * FROM films WHERE id = ?").get(id) as FilmRow | undefined;
    if (!row) return null;
    return this.formatFilm(row);
  }

  getFilms(userId: string) {
    return this.votes(userId).map((row) => ({
      id: row.id,
      tmdbId: row.tmdb_id,
      displayTitle: row.title,
      year: row.year,
      letterboxdUri: row.letterboxd_uri,
      posterBaseUrl: row.poster_base_url,
      countries: [],
      genres: [],
      actors: [],
      directors: [],
      writers: [],
      cinematographers: [],
      composers: [],
      detailsLoaded: false,
    }));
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
      displayTitle: row.title,
      year: row.year,
      letterboxdUri: row.letterboxd_uri,
      posterBaseUrl: row.poster_base_url,
      countries: normalizeCountries(parseJson<string[]>(row.countries_json)),
      genres: normalizeGenres(parseJson<string[]>(row.genres_json)),
      actors: displayActors(credits.filter((person) => person.role === "actor")),
      directors: credits.filter((person) => person.role === "director"),
      writers: credits.filter((person) => person.role === "writer"),
      cinematographers: credits.filter((person) => person.role === "cinematographer"),
      composers: credits.filter((person) => person.role === "composer"),
      detailsLoaded: true,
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
          return cast.slice(0, 5)
            .filter((person) => Boolean(person.profilePath))
            .map((person) => person.id);
        }))
      : null;
    for (const film of films) {
      const stored = peopleByFilm.get(film.id) ?? [];
      const list = role === "actor"
        ? stored.filter((person) => Boolean(person.profilePath) && eligibleActorIds!.has(person.id))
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
      filmography: person.films.map((id) => ({ id, contextData: { role } })),
      img: { photo: profilePath ? { x1: profilePath, x2: profilePath } : {} },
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
      filmography: uniqueCredits.map((credit) => ({ id: credit.filmId, contextData: { role } })),
      img: { photo: profilePath ? { x1: profilePath, x2: profilePath } : {} },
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

  private legacyDate(value: string | null) {
    if (!value) return "";
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(date.valueOf())) return value;
    return `${String(date.getUTCDate()).padStart(2, "0")}.${String(date.getUTCMonth() + 1).padStart(2, "0")}.${String(date.getUTCFullYear()).slice(-2)} 00:00`;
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

function displayActors(actors: PersonSummary[]) {
  return actors.slice(0, 5).filter((actor) => Boolean(actor.profilePath));
}
