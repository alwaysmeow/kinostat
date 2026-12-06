import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import request from "supertest";
import { strToU8, zipSync } from "fflate";
import { createApp } from "./app.js";
import { createDatabase, type AppDatabase } from "./db.js";
import { importLetterboxd } from "./services/letterboxd-import.js";
import { syncLetterboxd } from "./services/letterboxd-sync.js";
import { applyStoredRatingDateOverrides } from "./services/rating-date-overrides.js";
import { getTmdbMappingOverride } from "./services/tmdb-overrides.js";
import { replaceFilmPeople } from "./services/film-people.js";

let db: AppDatabase | undefined;
const temporaryDirectories: string[] = [];

afterEach(() => {
  db?.close();
  db = undefined;
  for (const directory of temporaryDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

describe("Letterboxd-compatible API", () => {
  it("overrides Left Behind (2015) to the Russian film with Dmitriy Nagiev", () => {
    assert.deepEqual(getTmdbMappingOverride("https://boxd.it/bg7o"), {
      tmdbId: 338944,
      mediaType: "movie",
    });
  });

  it("imports Letterboxd ratings and serves ratings with film details", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kinostat-test-"));
    temporaryDirectories.push(directory);
    fs.writeFileSync(path.join(directory, "ratings.csv"), [
      "Date,Name,Year,Letterboxd URI,Rating",
      "2026-01-02,Interstellar,2014,https://boxd.it/4VZ8,4.5",
    ].join("\n"));
    fs.writeFileSync(path.join(directory, "diary.csv"), [
      "Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date",
      "2026-01-03,Interstellar,2014,https://boxd.it/4VZ8,4.5,No,,2026-01-01",
    ].join("\n"));

    db = createDatabase(":memory:");
    await importLetterboxd(db, { source: directory, userId: "39950340", username: "alwaysmeow" });

    const app = createApp(db);
    const ratings = await request(app).get("/api/users/39950340/ratings").expect(200);
    assert.deepEqual(ratings.body, [{
      filmId: 1, title: "Interstellar", year: 2014, value: 9, effectiveDate: "2026-01-01",
      posterBaseUrl: null, letterboxdUri: "https://boxd.it/4VZ8",
    }]);
    const details = await request(app).get("/api/films/1").expect(200);
    assert.equal(details.body.title, "Interstellar");
    assert.deepEqual(details.body.awards, { items: [], checkedAt: null, refreshDue: false, status: "unchecked" });
    const refresh = await request(app).post("/api/films/1/awards/refresh").expect(200);
    assert.deepEqual(refresh.body, details.body.awards);

  });

  it("aggregates people, countries and genres from cached metadata", async () => {
    db = createDatabase(":memory:");
    db.prepare("INSERT INTO users (id, username) VALUES (?, ?)").run("1", "tester");
    const film = db.prepare(`INSERT INTO films
      (title, year, letterboxd_uri, countries_json, genres_json)
      VALUES (?, ?, ?, ?, ?)`)
      .run("Example", 2026, "https://letterboxd.com/film/example/", '["США"]', '["драма"]');
    replaceFilmPeople(db, Number(film.lastInsertRowid), [
      { id: 7, name: "Actor", profilePath: "https://example.com/actor.jpg", role: "actor" },
      { id: 8, name: "Director", role: "director" },
    ]);
    db.prepare("INSERT INTO ratings (user_id, film_id, value, rated_at) VALUES (?, ?, ?, ?)")
      .run("1", film.lastInsertRowid, 8, "2026-11-22");
    db.prepare(`INSERT INTO rating_date_overrides (user_id, film_id, rated_at)
      VALUES (?, ?, ?)`)
      .run("1", film.lastInsertRowid, "2025-04-03");

    const app = createApp(db);
    const actor = (await request(app).get("/api/people?user_id=1&role=actor").expect(200)).body[0];
    const director = (await request(app).get("/api/people?user_id=1&role=director").expect(200)).body[0];
    assert.equal(actor.name, "Actor");
    assert.equal(actor.averageVote, 8);
    assert.equal(director.name, "Director");
    assert.equal(director.averageVote, 8);
    assert.deepEqual((await request(app).get("/api/countries?user_id=1").expect(200)).body[0], { name: "США", films: [1], averageVote: 8 });
    assert.deepEqual((await request(app).get("/api/genres?user_id=1").expect(200)).body[0], { name: "драма", films: [1], averageVote: 8 });
    assert.equal((await request(app).get("/api/users/1/ratings").expect(200)).body[0].effectiveDate, "2025-04-03");

    db.prepare(`UPDATE rating_date_overrides SET rated_at = ?
      WHERE user_id = ? AND film_id = ?`)
      .run("2027-01-01", "1", film.lastInsertRowid);
    assert.equal((await request(app).get("/api/users/1/ratings").expect(200)).body[0].effectiveDate, "2026-11-22");
  });

  it("splits TMDB's composite action and adventure genre", async () => {
    db = createDatabase(":memory:");
    db.prepare("INSERT INTO users (id, username) VALUES (?, ?)").run("1", "tester");
    const film = db.prepare(`INSERT INTO films
      (title, year, letterboxd_uri, genres_json)
      VALUES (?, ?, ?, ?)`)
      .run(
        "Brigada",
        2002,
        "https://letterboxd.com/film/brigada/",
        '["action & adventure","action"]',
      );
    db.prepare("INSERT INTO ratings (user_id, film_id, value) VALUES (?, ?, ?)")
      .run("1", film.lastInsertRowid, 9);

    const app = createApp(db);
    assert.deepEqual(
      (await request(app).get("/api/genres?user_id=1").expect(200)).body,
      [
        { name: "action", films: [1], averageVote: 9 },
        { name: "adventure", films: [1], averageVote: 9 },
      ],
    );

    const details = (await request(app)
      .get(`/api/films/${film.lastInsertRowid}`)
      .expect(200)).body;
    assert.deepEqual(details.genres, ["action", "adventure"]);
  });

  it("restores rating date overrides from the tracked CSV", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kinostat-overrides-test-"));
    temporaryDirectories.push(directory);
    const source = path.join(directory, "rating-date-overrides.csv");
    fs.writeFileSync(source, [
      "user_id,tmdb_media_type,tmdb_id,letterboxd_uri,rated_at,source",
      "example,movie,123,https://boxd.it/example,2024-03-15,kinopoisk_export",
    ].join("\n"));

    db = createDatabase(":memory:");
    db.prepare("INSERT INTO users (id, username) VALUES (?, ?)").run("example", "example");
    const film = db.prepare(`INSERT INTO films
      (tmdb_id, tmdb_media_type, title, year, letterboxd_uri)
      VALUES (?, ?, ?, ?, ?)`)
      .run(123, "movie", "Example", 2024, "https://boxd.it/example");
    db.prepare(`INSERT INTO ratings (user_id, film_id, value, rated_at)
      VALUES (?, ?, ?, ?)`)
      .run("example", film.lastInsertRowid, 8, "2026-01-01");

    assert.deepEqual(applyStoredRatingDateOverrides(db, source), { total: 1, matched: 1 });
    const stored = db.prepare(`SELECT rated_at FROM rating_date_overrides
      WHERE user_id = ? AND film_id = ?`).get("example", film.lastInsertRowid) as { rated_at: string };
    assert.equal(stored.rated_at, "2024-03-15");
  });

  it("keeps actor cards limited to top-five cast while including their full filmography", async () => {
    db = createDatabase(":memory:");
    db.prepare("INSERT INTO users (id, username) VALUES (?, ?)").run("1", "tester");
    const actors = Array.from({ length: 7 }, (_, index) => ({
      id: index + 1,
      name: `Actor ${index + 1}`,
      profilePath: index === 0 ? null : `https://example.com/actor-${index + 1}.jpg`,
    }));
    const insertFilm = db.prepare(`INSERT INTO films
      (title, year, letterboxd_uri)
      VALUES (?, ?, ?)`);
    const ensemble = insertFilm.run(
      "Ensemble",
      2026,
      "https://letterboxd.com/film/ensemble/",
    );
    const leadingRole = insertFilm.run(
      "Leading Role",
      2025,
      "https://letterboxd.com/film/leading-role/",
    );
    replaceFilmPeople(db, Number(ensemble.lastInsertRowid), actors.map((actor) => ({ ...actor, role: "actor" })));
    replaceFilmPeople(db, Number(leadingRole.lastInsertRowid), [{ ...actors[5]!, role: "actor" }]);
    const addRating = db.prepare("INSERT INTO ratings (user_id, film_id, value) VALUES (?, ?, ?)");
    addRating.run("1", ensemble.lastInsertRowid, 8);
    addRating.run("1", leadingRole.lastInsertRowid, 9);

    const app = createApp(db);
    const people = (await request(app).get("/api/people?user_id=1&role=actor").expect(200)).body;
    assert.equal(people.length, 6);
    assert.equal(people.find((person: { id: number }) => person.id === 1).photo, null);
    assert.deepEqual(people.find((person: { id: number }) => person.id === 6).films, [1, 2]);
    assert.equal(people.some((person: { id: number }) => person.id === 7), false);

    const details = (await request(app).get(`/api/films/${ensemble.lastInsertRowid}`).expect(200)).body;
    assert.equal(details.actors.length, 5);
    assert.equal(details.actors[0].name, "Actor 1");
  });

  it("includes Crimea's leads despite TMDB cast order and a missing portrait", async () => {
    db = createDatabase(":memory:");
    db.prepare("INSERT INTO users (id, username) VALUES ('1', 'tester')").run();
    const film = db.prepare(`INSERT INTO films (tmdb_id, title, year, letterboxd_uri)
      VALUES (469114, 'Crimea', 2017, 'https://boxd.it/gNVm')`).run();
    db.prepare("INSERT INTO ratings (user_id, film_id, value) VALUES ('1', ?, 7)").run(film.lastInsertRowid);
    replaceFilmPeople(db, Number(film.lastInsertRowid), [
      { id: 1899842, name: "Evgeniya Lapova", profilePath: null, role: "actor" },
      { id: 1, name: "Pavel Kraynov", role: "actor" },
      { id: 2, name: "Pavel Trubiner", role: "actor" },
      { id: 3, name: "Boris Shcherbakov", role: "actor" },
      { id: 4, name: "Elena Kotelnikova", role: "actor" },
      { id: 5, name: "Aleksey Komashko", role: "actor" },
      { id: 1257180, name: "Roman Kurtsyn", role: "actor" },
    ]);
    const app = createApp(db);
    const details = (await request(app).get(`/api/films/${film.lastInsertRowid}`).expect(200)).body;
    assert.deepEqual(details.actors.map((actor: { name: string }) => actor.name), [
      "Roman Kurtsyn", "Evgeniya Lapova", "Pavel Kraynov", "Pavel Trubiner", "Boris Shcherbakov",
    ]);
    const people = (await request(app).get("/api/people?user_id=1&role=actor").expect(200)).body;
    assert.ok(people.some((person: { id: number }) => person.id === 1257180));
    assert.ok(people.some((person: { id: number }) => person.id === 1899842));
    assert.ok(!people.some((person: { id: number }) => person.id === 4));
  });

  it("counts an actor only once when TMDB lists multiple roles in one film", async () => {
    db = createDatabase(":memory:");
    db.prepare("INSERT INTO users (id, username) VALUES (?, ?)").run("1", "tester");
    const actors = [
      { id: 10, name: "Olivia Colman", profilePath: "https://example.com/olivia.jpg", roleDetails: "Role one" },
      { id: 10, name: "Olivia Colman", profilePath: "https://example.com/olivia.jpg", roleDetails: "Role two" },
    ];
    const film = db.prepare(`INSERT INTO films (title, year, letterboxd_uri)
      VALUES (?, ?, ?)`)
      .run("Wicker", 2026, "https://letterboxd.com/film/wicker/");
    replaceFilmPeople(db, Number(film.lastInsertRowid), actors.map((actor) => ({ ...actor, role: "actor" })));
    db.prepare("INSERT INTO ratings (user_id, film_id, value) VALUES (?, ?, ?)")
      .run("1", film.lastInsertRowid, 4);

    const person = (await request(createApp(db)).get("/api/people?user_id=1&role=actor").expect(200)).body[0];
    assert.deepEqual(person.films, [Number(film.lastInsertRowid)]);
    assert.equal(person.averageVote, 4);
    const details = (await request(createApp(db)).get("/api/object?type=person&user_id=1&role=actor&id=10").expect(200)).body.person;
    assert.deepEqual(details.films, [Number(film.lastInsertRowid)]);
    assert.equal(details.averageVote, 4);
  });

  it("syncs rated films from a public Letterboxd RSS feed", async () => {
    db = createDatabase(":memory:");
    const xml = `<?xml version="1.0"?><rss><channel><item>
      <link>https://letterboxd.com/example/film/interstellar/</link>
      <letterboxd:filmTitle>Interstellar</letterboxd:filmTitle>
      <letterboxd:filmYear>2014</letterboxd:filmYear>
      <letterboxd:memberRating>4.5</letterboxd:memberRating>
      <letterboxd:watchedDate>2026-01-01</letterboxd:watchedDate>
      <tmdb:movieId>157336</tmdb:movieId>
      <description><![CDATA[<img src="https://example.com/poster.jpg"/>]]></description>
    </item></channel></rss>`;
    const result = await syncLetterboxd(db, {
      username: "Example",
      fetcher: async () => new Response(xml, { status: 200 }),
    });

    assert.equal(result.synced, 1);
    const votes = (await request(createApp(db)).get("/api/users/example/ratings").expect(200)).body;
    assert.equal(votes[0].value, 9);
    const film = await request(createApp(db)).get(`/api/films/${votes[0].filmId}`).expect(200);
    assert.equal(film.body.tmdbId, 157336);
    assert.equal(votes[0].letterboxdUri, "https://letterboxd.com/film/interstellar/");
  });

  it("keeps movie and TV entries with the same TMDB ID separate", async () => {
    db = createDatabase(":memory:");
    const xml = `<?xml version="1.0"?><rss><channel>
      <item>
        <link>https://letterboxd.com/example/film/adolescence-2025/</link>
        <letterboxd:filmTitle>Adolescence</letterboxd:filmTitle>
        <letterboxd:filmYear>2025</letterboxd:filmYear>
        <letterboxd:memberRating>3.5</letterboxd:memberRating>
        <tmdb:tvId>249042</tmdb:tvId>
      </item>
      <item>
        <link>https://letterboxd.com/example/film/all-i-want-for-christmas/</link>
        <letterboxd:filmTitle>All I Want for Christmas</letterboxd:filmTitle>
        <letterboxd:filmYear>2013</letterboxd:filmYear>
        <letterboxd:memberRating>2.0</letterboxd:memberRating>
        <tmdb:movieId>249042</tmdb:movieId>
      </item>
    </channel></rss>`;

    await syncLetterboxd(db, {
      username: "Example",
      fetcher: async () => new Response(xml, { status: 200 }),
    });

    const films = db.prepare(`SELECT title, tmdb_media_type AS mediaType
      FROM films WHERE tmdb_id = 249042 ORDER BY tmdb_media_type`).all();
    assert.deepEqual(films, [
      { title: "All I Want for Christmas", mediaType: "movie" },
      { title: "Adolescence", mediaType: "tv" },
    ]);
  });

  it("imports a Letterboxd ZIP through the HTTP API", async () => {
    db = createDatabase(":memory:");
    db.prepare("INSERT INTO users (id, username) VALUES (?, ?)").run("example", "example");
    const phantom = db.prepare("INSERT INTO films (title, year, letterboxd_uri) VALUES (?, ?, ?)")
      .run("Phantom", 2000, "https://letterboxd.com/film/phantom/");
    db.prepare("INSERT INTO ratings (user_id, film_id, value) VALUES (?, ?, ?)")
      .run("example", phantom.lastInsertRowid, 1);
    const archive = Buffer.from(zipSync({
      "profile.csv": strToU8("Date Joined,Username\n2026-01-01,example"),
      "ratings.csv": strToU8([
        "Date,Name,Year,Letterboxd URI,Rating",
        "2026-01-02,Interstellar,2014,https://letterboxd.com/film/interstellar/,4.5",
      ].join("\n")),
    }));

    const imported = await request(createApp(db))
      .post("/api/import")
      .set("Content-Type", "application/zip")
      .send(archive)
      .expect(200);
    assert.equal(imported.body.imported, 1);
    assert.equal(imported.body.username, "example");
    assert.equal(imported.body.removed, 1);

    const votes = (await request(createApp(db)).get("/api/users/example/ratings").expect(200)).body;
    assert.equal(votes.length, 1);
    assert.equal(votes[0].value, 9);

    const staleRss = `<?xml version="1.0"?><rss><channel><item>
      <pubDate>Mon, 1 Jan 2024 00:00:00 +0000</pubDate>
      <link>https://letterboxd.com/example/film/phantom/</link>
      <letterboxd:filmTitle>Phantom</letterboxd:filmTitle>
      <letterboxd:filmYear>2000</letterboxd:filmYear>
      <letterboxd:memberRating>1.0</letterboxd:memberRating>
      <letterboxd:watchedDate>2024-01-01</letterboxd:watchedDate>
      <tmdb:movieId>999999</tmdb:movieId>
    </item></channel></rss>`;
    const syncResult = await syncLetterboxd(db, {
      username: "example",
      fetcher: async () => new Response(staleRss, { status: 200 }),
    });
    assert.equal(syncResult.synced, 0);
    assert.equal(syncResult.skippedBeforeFullImport, 1);
    const afterSync = (await request(createApp(db)).get("/api/users/example/ratings").expect(200)).body;
    assert.equal(afterSync.length, 1);
  });
});
