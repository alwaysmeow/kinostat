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
      awarddb_has_awards INTEGER CHECK(awarddb_has_awards IN (0, 1)),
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
  if (!filmColumns.some((column) => column.name === "awarddb_has_awards")) {
    db.exec("ALTER TABLE films ADD COLUMN awarddb_has_awards INTEGER CHECK(awarddb_has_awards IN (0, 1))");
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
  db.exec(`CREATE TABLE IF NOT EXISTS awarddb_entities (
    entity_type TEXT NOT NULL CHECK(entity_type IN ('film', 'person')),
    entity_id INTEGER NOT NULL,
    awarddb_id TEXT,
    source_url TEXT,
    fetched_at INTEGER NOT NULL,
    details_version INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (entity_type, entity_id)
  );
  CREATE TABLE IF NOT EXISTS awarddb_awards (
    entity_type TEXT NOT NULL,
    entity_id INTEGER NOT NULL,
    award_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('win', 'award', 'nomination')),
    organization TEXT NOT NULL,
    category TEXT NOT NULL,
    year INTEGER NOT NULL,
    context TEXT,
    work_ids_json TEXT NOT NULL DEFAULT '[]',
    work_refs_json TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY (entity_type, entity_id, award_id),
    FOREIGN KEY (entity_type, entity_id) REFERENCES awarddb_entities(entity_type, entity_id) ON DELETE CASCADE
  )`);
  const entityColumns = db.prepare("PRAGMA table_info(awarddb_entities)").all() as Array<{ name: string }>;
  if (!entityColumns.some((column) => column.name === "details_version")) {
    db.exec("ALTER TABLE awarddb_entities ADD COLUMN details_version INTEGER NOT NULL DEFAULT 0");
  }
  const awardColumns = db.prepare("PRAGMA table_info(awarddb_awards)").all() as Array<{ name: string }>;
  if (!awardColumns.some((column) => column.name === "context")) {
    db.exec("ALTER TABLE awarddb_awards ADD COLUMN context TEXT");
  }
  if (!awardColumns.some((column) => column.name === "work_ids_json")) {
    db.exec("ALTER TABLE awarddb_awards ADD COLUMN work_ids_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!awardColumns.some((column) => column.name === "work_refs_json")) {
    db.exec("ALTER TABLE awarddb_awards ADD COLUMN work_refs_json TEXT NOT NULL DEFAULT '[]'");
  }
  db.exec(`CREATE TABLE IF NOT EXISTS awarddb_work_matches (
    awarddb_work_id TEXT PRIMARY KEY,
    tmdb_id INTEGER,
    tmdb_media_type TEXT CHECK(tmdb_media_type IN ('movie', 'tv')),
    checked_at INTEGER NOT NULL
  )`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS films_awarddb_identity_changed
    AFTER UPDATE OF tmdb_id, tmdb_media_type ON films
    WHEN OLD.tmdb_id IS NOT NEW.tmdb_id OR OLD.tmdb_media_type IS NOT NEW.tmdb_media_type
    BEGIN
      DELETE FROM awarddb_entities WHERE entity_type = 'film' AND entity_id = NEW.id;
      UPDATE films SET awarddb_has_awards = NULL WHERE id = NEW.id;
    END;
  CREATE TRIGGER IF NOT EXISTS films_awarddb_deleted
    AFTER DELETE ON films
    BEGIN
      DELETE FROM awarddb_entities WHERE entity_type = 'film' AND entity_id = OLD.id;
    END;
  CREATE TRIGGER IF NOT EXISTS people_awarddb_deleted
    AFTER DELETE ON people
    BEGIN
      DELETE FROM awarddb_entities WHERE entity_type = 'person' AND entity_id = OLD.id;
    END`);
  migrateAwardDbCache(db);
  db.exec(`UPDATE films SET awarddb_has_awards = CASE
    WHEN EXISTS (SELECT 1 FROM awarddb_awards a WHERE a.entity_type = 'film' AND a.entity_id = films.id) THEN 1
    WHEN EXISTS (SELECT 1 FROM awarddb_entities e WHERE e.entity_type = 'film' AND e.entity_id = films.id AND e.awarddb_id IS NOT NULL) THEN 0
    ELSE NULL END
    WHERE EXISTS (SELECT 1 FROM awarddb_entities e WHERE e.entity_type = 'film' AND e.entity_id = films.id)`);
  applyStoredRatingDateOverrides(db);
  return db;
}

function migrateAwardDbCache(db: AppDatabase) {
  const legacy = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'awarddb_cache'").get();
  if (!legacy) return;
  const rows = db.prepare("SELECT entity_type AS entityType, entity_id AS entityId, result_json AS resultJson, fetched_at AS fetchedAt FROM awarddb_cache").all() as Array<{
    entityType: string; entityId: number; resultJson: string; fetchedAt: number;
  }>;
  const insertEntity = db.prepare(`INSERT OR IGNORE INTO awarddb_entities
    (entity_type, entity_id, awarddb_id, source_url, fetched_at) VALUES (?, ?, NULL, ?, ?)`);
  const insertAward = db.prepare(`INSERT OR IGNORE INTO awarddb_awards
    (entity_type, entity_id, award_id, status, organization, category, year) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  db.transaction(() => {
    for (const row of rows) {
      let result: { url?: string | null; awards?: Array<{ id: string; status: string; organization: string; category: string; year: number }> };
      try { result = JSON.parse(row.resultJson); } catch { continue; }
      if (row.entityType !== "film" && row.entityType !== "person") continue;
      insertEntity.run(row.entityType, row.entityId, result.url ?? null, row.fetchedAt);
      for (const award of result.awards ?? []) {
        if (!["win", "award", "nomination"].includes(award.status)) continue;
        insertAward.run(row.entityType, row.entityId, award.id, award.status, award.organization, award.category, award.year);
      }
    }
    db.exec("DROP TABLE awarddb_cache");
  })();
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
        awarddb_has_awards INTEGER CHECK(awarddb_has_awards IN (0, 1)),
        UNIQUE(tmdb_media_type, tmdb_id)
      );
      INSERT INTO films_new (
        id, tmdb_id, tmdb_media_type, title, year, letterboxd_uri,
        poster_base_url, countries_json, genres_json${legacyColumns}, enriched_at, awarddb_has_awards
      )
      SELECT
        id, tmdb_id, tmdb_media_type, title, year, letterboxd_uri,
        poster_base_url, countries_json, genres_json${legacyColumns}, enriched_at, awarddb_has_awards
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
