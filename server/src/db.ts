import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "./config.js";
import { applyStoredRatingDateOverrides } from "./services/rating-date-overrides.js";

export type AppDatabase = Database.Database;

export function createDatabase(filename = config.databasePath): AppDatabase {
  if (filename !== ":memory:") fs.mkdirSync(path.dirname(filename), { recursive: true });
  const db = new Database(filename);
  db.pragma("foreign_keys = ON");
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      full_import_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS films (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tmdb_id INTEGER,
      tmdb_media_type TEXT NOT NULL DEFAULT 'movie',
      title TEXT NOT NULL,
      year INTEGER NOT NULL,
      letterboxd_uri TEXT NOT NULL UNIQUE,
      poster_base_url TEXT,
      countries_json TEXT NOT NULL DEFAULT '[]',
      genres_json TEXT NOT NULL DEFAULT '[]',
      enriched_at TEXT,
      UNIQUE(tmdb_media_type, tmdb_id)
    );

    CREATE TABLE IF NOT EXISTS ratings (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      film_id INTEGER NOT NULL REFERENCES films(id) ON DELETE CASCADE,
      value INTEGER NOT NULL CHECK(value BETWEEN 1 AND 10),
      rated_at TEXT,
      watched_at TEXT,
      PRIMARY KEY (user_id, film_id)
    );

    CREATE TABLE IF NOT EXISTS rating_date_overrides (
      user_id TEXT NOT NULL,
      film_id INTEGER NOT NULL REFERENCES films(id) ON DELETE CASCADE,
      rated_at TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'kinopoisk_export',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, film_id)
    );

    CREATE INDEX IF NOT EXISTS ratings_user_id_idx ON ratings(user_id);
    CREATE INDEX IF NOT EXISTS rating_date_overrides_user_id_idx ON rating_date_overrides(user_id);
  `);
  const userColumns = db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
  if (!userColumns.some((column) => column.name === "full_import_at")) {
    db.exec("ALTER TABLE users ADD COLUMN full_import_at TEXT");
  }
  const filmColumns = db.prepare("PRAGMA table_info(films)").all() as Array<{ name: string }>;
  if (!filmColumns.some((column) => column.name === "tmdb_media_type")) {
    db.exec("ALTER TABLE films ADD COLUMN tmdb_media_type TEXT NOT NULL DEFAULT 'movie'");
  }
  migrateGlobalTmdbIdUniqueness(db);
  mergeDuplicateFilms(db);
  db.exec(`CREATE TABLE IF NOT EXISTS people (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    original_name TEXT,
    profile_path TEXT
  );
  CREATE TABLE IF NOT EXISTS film_people (
    film_id INTEGER NOT NULL REFERENCES films(id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK(role IN ('actor', 'director', 'writer', 'cinematographer', 'composer')),
    role_details TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (film_id, person_id, role)
  )`);
  const peopleColumns = db.prepare("PRAGMA table_info(people)").all() as Array<{ name: string }>;
  if (!peopleColumns.some((column) => column.name === "gender")) {
    db.exec("ALTER TABLE people ADD COLUMN gender INTEGER");
  }
  if (!peopleColumns.some((column) => column.name === "person_details_fetched_at")) {
    db.exec("ALTER TABLE people ADD COLUMN person_details_fetched_at TEXT");
  }
  migrateFilmPeopleSchema(db);
  migrateLegacyFilmPeople(db);
  applyStoredRatingDateOverrides(db);
  return db;
}

function migrateFilmPeopleSchema(db: AppDatabase) {
  const columns = db.prepare("PRAGMA table_info(film_people)").all() as Array<{ name: string }>;
  const columnNames = new Set(columns.map((column) => column.name));
  if (columnNames.has("name")) {
    db.transaction(() => {
      db.exec(`CREATE TABLE film_people_new (
        film_id INTEGER NOT NULL REFERENCES films(id) ON DELETE CASCADE,
        person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('actor', 'director', 'writer', 'cinematographer', 'composer')),
        role_details TEXT,
        position INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (film_id, person_id, role)
      )`);
      db.exec(`INSERT OR IGNORE INTO people (id, name, original_name, profile_path)
        SELECT person_id, MAX(name), MAX(original_name), MAX(profile_path)
        FROM film_people GROUP BY person_id`);
      const position = columnNames.has("position") ? "position" : "rowid";
      db.exec(`INSERT OR IGNORE INTO film_people_new
        (film_id, person_id, role, role_details, position)
        SELECT film_id, person_id, role, role_details, ${position} FROM film_people`);
      db.exec("DROP TABLE film_people; ALTER TABLE film_people_new RENAME TO film_people");
    })();
  } else if (!columnNames.has("position")) {
    db.exec("ALTER TABLE film_people ADD COLUMN position INTEGER NOT NULL DEFAULT 0");
  }
  db.exec("CREATE INDEX IF NOT EXISTS film_people_role_film_idx ON film_people(role, film_id)");
}

function migrateLegacyFilmPeople(db: AppDatabase) {
  const filmColumns = db.prepare("PRAGMA table_info(films)").all() as Array<{ name: string }>;
  if (!filmColumns.some((column) => column.name === "actors_json")) return;
  const films = db.prepare("SELECT id, actors_json, directors_json FROM films").all() as Array<{
    id: number; actors_json: string; directors_json: string;
  }>;
  const insert = db.prepare(`INSERT OR IGNORE INTO film_people
    (film_id, person_id, role, role_details, position)
    VALUES (?, ?, ?, ?, ?)`);
  const upsertPerson = db.prepare(`INSERT INTO people (id, name, original_name, profile_path)
    VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      original_name = COALESCE(excluded.original_name, people.original_name),
      profile_path = COALESCE(excluded.profile_path, people.profile_path)`);
  db.transaction(() => {
    for (const film of films) {
      for (const [role, json] of [["actor", film.actors_json], ["director", film.directors_json]] as const) {
        let people: Array<{ id?: number; name?: string; originalName?: string; profilePath?: string | null; roleDetails?: string }>;
        try { people = JSON.parse(json); } catch { continue; }
        for (const [position, person] of people.entries()) {
          if (!Number.isInteger(person.id) || !person.name) continue;
          upsertPerson.run(person.id, person.name, person.originalName ?? null, person.profilePath ?? null);
          insert.run(film.id, person.id, role, person.roleDetails ?? null, position);
        }
      }
    }
    db.exec("ALTER TABLE films DROP COLUMN actors_json; ALTER TABLE films DROP COLUMN directors_json");
  })();
}

function migrateGlobalTmdbIdUniqueness(db: AppDatabase) {
  const indexes = db.prepare("PRAGMA index_list(films)").all() as Array<{
    name: string;
    unique: number;
  }>;
  const hasGlobalTmdbIdConstraint = indexes.some((index) => {
    if (!index.unique) return false;
    const columns = db.prepare(`PRAGMA index_info('${index.name.replaceAll("'", "''")}')`)
      .all() as Array<{ name: string }>;
    return columns.length === 1 && columns[0]?.name === "tmdb_id";
  });
  if (!hasGlobalTmdbIdConstraint) return;

  const filmColumns = db.prepare("PRAGMA table_info(films)").all() as Array<{ name: string }>;
  const hasLegacyPeople = filmColumns.some((column) => column.name === "actors_json");
  const legacyDefinitions = hasLegacyPeople
    ? ", actors_json TEXT NOT NULL DEFAULT '[]', directors_json TEXT NOT NULL DEFAULT '[]'"
    : "";
  const legacyColumns = hasLegacyPeople ? ", actors_json, directors_json" : "";

  db.pragma("foreign_keys = OFF");
  try {
    db.exec(`
      BEGIN;
      CREATE TABLE films_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tmdb_id INTEGER,
        tmdb_media_type TEXT NOT NULL DEFAULT 'movie',
        title TEXT NOT NULL,
        year INTEGER NOT NULL,
        letterboxd_uri TEXT NOT NULL UNIQUE,
        poster_base_url TEXT,
        countries_json TEXT NOT NULL DEFAULT '[]',
        genres_json TEXT NOT NULL DEFAULT '[]'${legacyDefinitions},
        enriched_at TEXT,
        UNIQUE(tmdb_media_type, tmdb_id)
      );
      INSERT INTO films_new (
        id, tmdb_id, tmdb_media_type, title, year, letterboxd_uri,
        poster_base_url, countries_json, genres_json${legacyColumns}, enriched_at
      )
      SELECT
        id, tmdb_id, tmdb_media_type, title, year, letterboxd_uri,
        poster_base_url, countries_json, genres_json${legacyColumns}, enriched_at
      FROM films;
      DROP TABLE films;
      ALTER TABLE films_new RENAME TO films;
      COMMIT;
    `);
  } catch (error) {
    if (db.inTransaction) db.exec("ROLLBACK");
    throw error;
  } finally {
    db.pragma("foreign_keys = ON");
  }
}

function mergeDuplicateFilms(db: AppDatabase) {
  const groups = db.prepare(`
    SELECT lower(trim(title)) normalized_title, year
    FROM films
    GROUP BY lower(trim(title)), year
    HAVING COUNT(*) > 1
      AND SUM(CASE WHEN tmdb_id IS NOT NULL THEN 1 ELSE 0 END) = 1
  `).all() as Array<{ normalized_title: string; year: number }>;

  const filmsForGroup = db.prepare(`
    SELECT id, tmdb_id FROM films
    WHERE lower(trim(title)) = ? AND year = ?
    ORDER BY (tmdb_id IS NOT NULL) DESC, (enriched_at IS NOT NULL) DESC, id ASC
  `);
  const ratingsForFilm = db.prepare("SELECT * FROM ratings WHERE film_id = ?");
  const mergeRating = db.prepare(`
    INSERT INTO ratings (user_id, film_id, value, rated_at, watched_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, film_id) DO UPDATE SET
      value = excluded.value,
      rated_at = COALESCE(excluded.rated_at, ratings.rated_at),
      watched_at = COALESCE(excluded.watched_at, ratings.watched_at)
  `);
  const deleteRatings = db.prepare("DELETE FROM ratings WHERE film_id = ?");
  const deleteFilm = db.prepare("DELETE FROM films WHERE id = ?");

  db.transaction(() => {
    for (const group of groups) {
      const films = filmsForGroup.all(group.normalized_title, group.year) as Array<{ id: number; tmdb_id: number | null }>;
      const canonical = films[0];
      if (!canonical?.tmdb_id) continue;
      for (const duplicate of films.slice(1)) {
        if (duplicate.tmdb_id !== null) continue;
        const ratings = ratingsForFilm.all(duplicate.id) as Array<{
          user_id: string; value: number; rated_at: string | null; watched_at: string | null;
        }>;
        for (const rating of ratings) {
          mergeRating.run(rating.user_id, canonical.id, rating.value, rating.rated_at, rating.watched_at);
        }
        deleteRatings.run(duplicate.id);
        deleteFilm.run(duplicate.id);
      }
    }
  })();
}
