import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createDatabase } from "./db.js";
import { AwardDbService } from "./services/awarddb.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function filmResponse(tmdbId: number, status: "win" | "nomination" = "win") {
  return {
    work: { id: "w-test", type: "film", url_slug: "test-film", identifiers: [{ id_type: "tmdb", status: "verified", value: String(tmdbId) }] },
    recognition: { units: [
      { id: "g-award", status, org_id: "oscars", category: { display_name: "Best Picture" }, event: { event_year: 2026 },
        recipients: [{ kind: "person", display_name: "Test Actor" }, { kind: "organization", display_name: "Test Studio" }] },
      { id: "g-selection", status: "selection", org_id: "cannes", event: { event_year: 2026 } },
    ] },
  };
}

function mockAwardDb(detail: () => object, calls: string[]) {
  globalThis.fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    const body = url.includes("/search?")
      ? { data: [{ public_id: "w-test", scope_type: "work", title: "Test Film", website_url: "/works/film/test-film" }] }
      : detail();
    return new Response(JSON.stringify(body), { status: 200 });
  };
}

function insertFilm(db: ReturnType<typeof createDatabase>, id: number, year: number, tmdbId = 597) {
  db.prepare("INSERT INTO films (id, tmdb_id, title, year, letterboxd_uri) VALUES (?, ?, ?, ?, ?)")
    .run(id, tmdbId, "Test Film", year, `https://letterboxd.com/film/test-${id}/`);
}

function value<T>(db: ReturnType<typeof createDatabase>, sql: string): T {
  return (db.prepare(sql).get() as { value: T }).value;
}

test("older films keep matched awards locally and do not request AwardDB again", async () => {
  const db = createDatabase(":memory:");
  try {
    insertFilm(db, 1, new Date().getUTCFullYear() - 2);
    const calls: string[] = [];
    mockAwardDb(() => filmResponse(597), calls);
    const service = new AwardDbService(db, "test-key");
    const first = await service.getAwards("film", 1);
    assert.equal(first?.awards.length, 1); // festival selection is not an award
    assert.equal(first?.awards[0]?.context, "Test Actor");
    assert.equal(value(db, "SELECT awarddb_has_awards AS value FROM films WHERE id = 1"), 1);
    assert.equal(value(db, "SELECT awarddb_id AS value FROM awarddb_entities WHERE entity_id = 1"), "w-test");
    assert.equal(value(db, "SELECT count(*) AS value FROM awarddb_awards"), 1);
    globalThis.fetch = async () => { throw new Error("must not fetch cached awards"); };
    assert.deepEqual((await service.getAwards("film", 1))?.awards, first.awards);
    assert.equal(calls.length, 2);
  } finally { db.close(); }
});

test("current and previous year films refresh by AwardDB ID and retain cached data on failure", async () => {
  for (const year of [new Date().getUTCFullYear(), new Date().getUTCFullYear() - 1]) {
    const db = createDatabase(":memory:");
    try {
      insertFilm(db, 1, year);
      let status: "win" | "nomination" = "win";
      const calls: string[] = [];
      mockAwardDb(() => filmResponse(597, status), calls);
      const service = new AwardDbService(db, "test-key");
      await service.getAwards("film", 1);
      status = "nomination";
      assert.equal((await service.getAwards("film", 1))?.awards[0]?.status, "nomination");
      assert.equal(calls.filter((url) => url.includes("/search?")).length, 1);
      assert.equal(calls.filter((url) => url.includes("/works/w-test")).length, 2);
      globalThis.fetch = async () => { throw new Error("AwardDB unavailable"); };
      assert.equal((await service.getAwards("film", 1))?.awards[0]?.status, "nomination");
    } finally { db.close(); }
  }
});

test("unmatched films remain unconfirmed, and identity changes clear stored awards", async () => {
  const db = createDatabase(":memory:");
  try {
    insertFilm(db, 1, new Date().getUTCFullYear() - 2);
    globalThis.fetch = async () => new Response(JSON.stringify({ data: [] }), { status: 200 });
    const service = new AwardDbService(db, "test-key");
    assert.equal((await service.getAwards("film", 1))?.awards.length, 0);
    assert.equal(value(db, "SELECT awarddb_has_awards AS value FROM films WHERE id = 1"), null);
    const calls: string[] = [];
    mockAwardDb(() => filmResponse(597), calls);
    db.prepare("UPDATE films SET tmdb_id = 598 WHERE id = 1").run();
    assert.equal(value(db, "SELECT count(*) AS value FROM awarddb_entities"), 0);
    // A changed identity is checked again; the old TMDB match cannot be reused.
    assert.equal((await service.getAwards("film", 1))?.awards.length, 0);
    assert.equal(value(db, "SELECT awarddb_has_awards AS value FROM films WHERE id = 1"), null);
    assert.ok(calls.length > 0);
  } finally { db.close(); }
});

test("person cards use only personal recognition, not work credits", async () => {
  const db = createDatabase(":memory:");
  try {
    db.prepare("INSERT INTO people (id, name) VALUES (?, ?)").run(5064, "Meryl Streep");
    globalThis.fetch = async (input) => new Response(JSON.stringify(String(input).includes("/search?")
      ? { data: [{ public_id: "p-test", scope_type: "person", title: "Meryl Streep" }] }
      : { person: { id: "p-test", kind: "person", identifiers: [{ id_type: "tmdb", status: "verified", value: "5064" }] },
          recognition: { personal: { units: [{ id: "g-personal", status: "win", org_id: "oscars", category: { display_name: "Best Actress" }, event: { event_year: 2026 },
            works: [{ role: "associated", display_title: "Test Movie" }] }] },
            work_credits: { units: [{ id: "g-credit", status: "award", org_id: "cannes" }] } } }), { status: 200 });
    const result = await new AwardDbService(db, "test-key").getAwards("person", 5064);
    assert.deepEqual(result?.awards.map((award) => award.id), ["g-personal"]);
    assert.equal(result?.awards[0]?.context, "Test Movie");
  } finally { db.close(); }
});

test("TV series cannot inherit a film award with the same numeric TMDB ID", async () => {
  const db = createDatabase(":memory:");
  try {
    db.prepare("INSERT INTO films (id, tmdb_id, tmdb_media_type, title, year, letterboxd_uri) VALUES (?, ?, 'tv', ?, ?, ?)")
      .run(1, 597, "Test Series", 2020, "https://letterboxd.com/film/test-series/");
    const calls: string[] = [];
    mockAwardDb(() => filmResponse(597), calls);
    const result = await new AwardDbService(db, "test-key").getAwards("film", 1);
    assert.deepEqual(result?.awards, []);
    assert.equal(value(db, "SELECT awarddb_has_awards AS value FROM films WHERE id = 1"), null);
    assert.ok(calls.length > 0);
  } finally { db.close(); }
});

test("legacy awards refresh through their saved AwardDB URL", async () => {
  const db = createDatabase(":memory:");
  try {
    insertFilm(db, 1, 2008, 10139);
    db.prepare("INSERT INTO awarddb_entities (entity_type, entity_id, source_url, fetched_at) VALUES (?, ?, ?, ?)")
      .run("film", 1, "https://awarddb.com/works/film/milk-2", Date.now());
    db.prepare("INSERT INTO awarddb_awards (entity_type, entity_id, award_id, status, organization, category, year) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("film", 1, "g-award", "win", "Academy Awards", "Actor", 2009);
    const calls: string[] = [];
    mockAwardDb(() => filmResponse(10139), calls);
    const service = new AwardDbService(db, "test-key");
    assert.equal((await service.getAwards("film", 1))?.awards[0]?.context, "Test Actor");
    assert.ok(calls[0]?.includes("/works/milk-2"));
    assert.equal(value(db, "SELECT details_version AS value FROM awarddb_entities WHERE entity_id = 1"), 5);
    assert.equal(value(db, "SELECT context AS value FROM awarddb_awards WHERE entity_id = 1"), "Test Actor");
  } finally { db.close(); }
});

test("person awards marked by the old context parser are refreshed", async () => {
  const db = createDatabase(":memory:");
  try {
    db.prepare("INSERT INTO people (id, name) VALUES (?, ?)").run(525, "Christopher Nolan");
    db.prepare("INSERT INTO awarddb_entities (entity_type, entity_id, awarddb_id, fetched_at, details_version) VALUES (?, ?, ?, ?, 1)")
      .run("person", 525, "p-9jx", Date.now());
    db.prepare("INSERT INTO awarddb_awards (entity_type, entity_id, award_id, status, organization, category, year) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("person", 525, "g-test", "win", "Academy Awards", "Directing", 2024);
    const calls: string[] = [];
    globalThis.fetch = async (input) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ person: { id: "p-9jx", kind: "person", identifiers: [{ id_type: "tmdb", status: "verified", value: "525" }] },
        recognition: { personal: { units: [{ id: "g-test", status: "win", org_id: "oscars", category: { display_name: "Directing" }, event: { event_year: 2024 },
          works: [{ role: "associated", display_title: "Oppenheimer" }] }] } } }), { status: 200 });
    };
    const result = await new AwardDbService(db, "test-key").getAwards("person", 525);
    assert.equal(result?.awards[0]?.context, "Oppenheimer");
    assert.ok(calls[0]?.includes("/people/p-9jx"));
    assert.equal(value(db, "SELECT details_version AS value FROM awarddb_entities WHERE entity_id = 525"), 5);
    assert.equal(value(db, "SELECT context AS value FROM awarddb_awards WHERE entity_id = 525"), "Oppenheimer");
  } finally { db.close(); }
});

test("shared awards show only the work linked to the selected recipient", async () => {
  const db = createDatabase(":memory:");
  try {
    db.prepare("INSERT INTO people (id, name) VALUES (?, ?)").run(4762, "Paul Thomas Anderson");
    globalThis.fetch = async (input) => new Response(JSON.stringify(String(input).includes("/search?")
      ? { data: [{ public_id: "p-4rz", scope_type: "person", title: "Paul Thomas Anderson" }] }
      : { person: { id: "p-4rz", kind: "person", identifiers: [{ id_type: "tmdb", status: "verified", value: "4762" }] },
          recognition: { personal: { units: [{ id: "g-shared", status: "award", org_id: "cannes", category: { display_name: "Best Director" }, event: { event_year: 2002 },
            works: [{ work_id: "w-1", display_title: "Punch-Drunk Love" }, { work_id: "w-2", display_title: "Chihwaseon" }],
            recipients: [{ person_id: "p-4rz", kind: "person", work_id: "w-1" }, { person_id: "p-other", kind: "person", work_id: "w-2" }] }] } } }), { status: 200 });
    const result = await new AwardDbService(db, "test-key").getAwards("person", 4762);
    assert.equal(result?.awards[0]?.context, "Punch-Drunk Love");
  } finally { db.close(); }
});

test("person awards follow the current user's rated films", async () => {
  const db = createDatabase(":memory:");
  try {
    db.prepare("INSERT INTO people (id, name) VALUES (?, ?)").run(525, "Christopher Nolan");
    insertFilm(db, 1, 2010, 100);
    insertFilm(db, 2, 2020, 200);
    db.prepare("INSERT INTO users (id, username) VALUES (?, ?)").run("a", "a");
    db.prepare("INSERT INTO users (id, username) VALUES (?, ?)").run("b", "b");
    db.prepare("INSERT INTO ratings (user_id, film_id, value) VALUES (?, ?, ?)").run("a", 1, 8);
    db.prepare("INSERT INTO ratings (user_id, film_id, value) VALUES (?, ?, ?)").run("b", 2, 7);
    const calls: string[] = [];
    globalThis.fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      let body: object;
      if (url.includes("/search?")) body = { data: [{ public_id: "p-nolan", scope_type: "person", title: "Christopher Nolan" }] };
      else if (url.includes("/people/p-nolan")) body = {
        person: { id: "p-nolan", kind: "person", identifiers: [{ id_type: "tmdb", status: "verified", value: "525" }] },
        recognition: { personal: { units: [
          { id: "g-one", status: "win", org_id: "oscars", category: { display_name: "Directing" }, works: [{ work_id: "w-one", display_title: "Rated Film" }] },
          { id: "g-two", status: "nomination", org_id: "oscars", category: { display_name: "Directing" }, works: [{ work_id: "w-two", display_title: "Other Film" }] },
          { id: "g-shared", status: "award", org_id: "cannes", category: { display_name: "Special Award" }, works: [{ work_id: "w-one", display_title: "Rated Film" }, { work_id: "w-two", display_title: "Other Film" }] },
        ] } },
      };
      else body = { work: { id: url.includes("w-one") ? "w-one" : "w-two", type: "film", identifiers: [{ id_type: "tmdb", status: "verified", value: url.includes("w-one") ? "100" : "200" }] } };
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const service = new AwardDbService(db, "test-key");
    const awardsA = (await service.getAwards("person", 525, "a"))?.awards;
    assert.deepEqual(awardsA?.map((award) => award.id), ["g-one", "g-shared"]);
    assert.equal(awardsA?.find((award) => award.id === "g-shared")?.context, "Rated Film");
    const workRequests = calls.filter((url) => url.includes("/works/"));
    assert.equal(workRequests.length, 2);
    const awardsB = (await service.getAwards("person", 525, "b"))?.awards;
    assert.deepEqual(awardsB?.map((award) => award.id), ["g-two", "g-shared"]);
    assert.equal(awardsB?.find((award) => award.id === "g-shared")?.context, "Other Film");
    assert.equal(calls.filter((url) => url.includes("/works/")).length, 2);
    db.prepare("DELETE FROM ratings WHERE user_id = ? AND film_id = ?").run("a", 1);
    assert.deepEqual((await service.getAwards("person", 525, "a"))?.awards, []);
  } finally { db.close(); }
});
