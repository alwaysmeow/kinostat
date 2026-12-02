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
    assert.equal(value(db, "SELECT details_version AS value FROM awarddb_entities WHERE entity_id = 1"), 8);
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
    assert.equal(value(db, "SELECT details_version AS value FROM awarddb_entities WHERE entity_id = 525"), 8);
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
    db.prepare("UPDATE films SET title = ? WHERE id = ?").run("Rated Film", 1);
    db.prepare("UPDATE films SET title = ? WHERE id = ?").run("Other Film", 2);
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
    assert.deepEqual((await service.getAwards("person", 525, "a"))?.careerCounts, {
      "Academy Awards": { win: 1, nomination: 1 },
      "Cannes Film Festival": { win: 1, nomination: 0 },
    });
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

test("Cannes Palme and Grand Prix count for credited directors, but other film prizes do not", async () => {
  const db = createDatabase(":memory:");
  try {
    db.prepare("INSERT INTO people (id, name) VALUES (?, ?)").run(8452, "Andrei Tarkovsky");
    insertFilm(db, 1, 1972, 593);
    db.prepare("UPDATE films SET title = ? WHERE id = ?").run("Solaris", 1);
    db.prepare("INSERT INTO users (id, username) VALUES (?, ?)").run("viewer", "viewer");
    db.prepare("INSERT INTO ratings (user_id, film_id, value) VALUES (?, ?, ?)").run("viewer", 1, 9);
    const calls: string[] = [];
    globalThis.fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      let body: object;
      if (url.includes("/people/p-gx")) body = {
        person: { id: "p-gx", kind: "person", identifiers: [] },
        recognition: { personal: { units: [] }, work_credits: { units: [
          { id: "s-1", status: "selection", org_id: "cannes", credits: [{ person_id: "p-gx", role: "director" }], works: [{ work_id: "w-solaris" }] },
          { id: "s-2", status: "selection", org_id: "cannes", credits: [{ person_id: "p-gx", role: "director" }], works: [{ work_id: "w-other" }] },
        ] } },
      };
      else {
        const solaris = url.includes("w-solaris");
        const workId = solaris ? "w-solaris" : "w-other";
        const title = solaris ? "Solaris" : "Other Film";
        body = { work: { id: workId, type: "film", identifiers: [{ id_type: "tmdb", status: "verified", value: solaris ? "593" : "999" }] },
          recognition: { units: [
            { id: solaris ? "g-solaris" : "g-other", status: "award", org_id: "cannes", category: { display_name: solaris ? "Jury's Special Grand Prix" : "Palme d'or" },
              event: { event_year: solaris ? 1972 : 1983 }, works: [{ work_id: workId, display_title: title }] },
            { id: `g-acting-${workId}`, status: "award", org_id: "cannes", category: { display_name: "Best Actress" },
              event: { event_year: solaris ? 1972 : 1983 }, works: [{ work_id: workId, display_title: title }] },
          ] } };
      }
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const service = new AwardDbService(db, "test-key");
    const result = await service.getAwards("person", 8452, "viewer");
    assert.deepEqual(result?.awards.map((award) => [award.id, award.context]), [["g-solaris", "Solaris"]]);
    assert.deepEqual(result?.careerCounts?.["Cannes Film Festival"], { win: 2, nomination: 0 });
    assert.ok(calls[0]?.includes("/people/p-gx"));
    assert.equal(value(db, "SELECT count(*) AS value FROM awarddb_awards WHERE entity_type = 'person'"), 2);
  } finally { db.close(); }
});

test("a verified person override resolves Zvyagintsev despite the different spelling", async () => {
  const db = createDatabase(":memory:");
  try {
    db.prepare("INSERT INTO people (id, name) VALUES (?, ?)").run(68519, "Andrei Zvyagintsev");
    insertFilm(db, 1, 2014, 265180);
    db.prepare("UPDATE films SET title = ? WHERE id = ?").run("Leviathan", 1);
    db.prepare("INSERT INTO users (id, username) VALUES (?, ?)").run("viewer", "viewer");
    db.prepare("INSERT INTO ratings (user_id, film_id, value) VALUES (?, ?, ?)").run("viewer", 1, 8);
    const calls: string[] = [];
    globalThis.fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/search?")) throw new Error("must use the verified AwardDB person ID");
      const body = url.includes("/people/p-r")
        ? { person: { id: "p-r", kind: "person", identifiers: [{ id_type: "tmdb", status: "verified", value: "68519" }] },
            recognition: { personal: { units: [{ id: "g-vb", status: "award", org_id: "cannes", category: { display_name: "Award for Best Screenplay" },
              event: { event_year: 2014 }, works: [{ work_id: "w-3qm", display_title: "Leviathan" }] }] } } }
        : { work: { id: "w-3qm", type: "film", identifiers: [{ id_type: "tmdb", status: "verified", value: "265180" }] } };
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const result = await new AwardDbService(db, "test-key").getAwards("person", 68519, "viewer");
    assert.deepEqual(result?.awards.map((award) => [award.category, award.context]), [["Award for Best Screenplay", "Leviathan"]]);
    assert.deepEqual(result?.careerCounts?.["Cannes Film Festival"], { win: 1, nomination: 0 });
    assert.ok(calls[0]?.includes("/people/p-r"));
  } finally { db.close(); }
});

test("Konchalovsky's second AwardDB identity adds career Grand Prix without showing an unrated film", async () => {
  const db = createDatabase(":memory:");
  try {
    db.prepare("INSERT INTO people (id, name) VALUES (?, ?)").run(58728, "Andrei Konchalovsky");
    insertFilm(db, 1, 1966, 895);
    db.prepare("INSERT INTO users (id, username) VALUES (?, ?)").run("viewer", "viewer");
    db.prepare("INSERT INTO ratings (user_id, film_id, value) VALUES (?, ?, ?)").run("viewer", 1, 9);
    const calls: string[] = [];
    globalThis.fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      const body = url.includes("/search?")
        ? { data: [{ public_id: "p-gs", scope_type: "person", title: "Andrei Konchalovsky" }] }
        : url.includes("/people/p-gs")
          ? { person: { id: "p-gs", kind: "person", identifiers: [{ id_type: "tmdb", status: "verified", value: "58728" }] }, recognition: { personal: { units: [] }, work_credits: { units: [] } } }
          : url.includes("/people/p-gt")
            ? { person: { id: "p-gt", kind: "person", identifiers: [] }, recognition: { personal: { units: [] }, work_credits: { units: [
                { id: "g-selection", status: "selection", org_id: "cannes", credits: [{ person_id: "p-gt", role: "director" }], works: [{ work_id: "w-5c7" }] },
              ] } } }
            : { work: { id: "w-5c7", type: "film", identifiers: [{ id_type: "tmdb", status: "verified", value: "68553" }] }, recognition: { units: [
                { id: "g-ap", status: "award", org_id: "cannes", category: { display_name: "Jury's Special Grand Prix" }, event: { event_year: 1979 }, works: [{ work_id: "w-5c7", display_title: "Siberiada" }] },
              ] } };
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const service = new AwardDbService(db, "test-key");
    const result = await service.getAwards("person", 58728, "viewer");
    assert.deepEqual(result?.awards, []);
    assert.deepEqual(result?.careerCounts?.["Cannes Film Festival"], { win: 1, nomination: 0 });
    assert.ok(calls.some((url) => url.includes("/people/p-gt")));
    assert.equal(value(db, "SELECT category AS value FROM awarddb_awards WHERE entity_type = 'person' AND entity_id = 58728"), "Jury's Special Grand Prix");
  } finally { db.close(); }
});

test("film cards read historical, recent and missing awards without network access", async () => {
  const db = createDatabase(":memory:");
  try {
    const year = new Date().getUTCFullYear();
    insertFilm(db, 1, year - 5);
    insertFilm(db, 2, year, 598);
    const service = new AwardDbService(db, "test-key");
    const calls: string[] = [];
    mockAwardDb(() => filmResponse(597), calls);
    assert.equal(service.filmSnapshot(1)?.status, "unchecked");
    await service.getAwards("film", 1);
    const requests = calls.length;
    db.prepare("UPDATE awarddb_entities SET details_version = 0, fetched_at = 0").run();
    const archived = service.filmSnapshot(1);
    assert.equal(archived?.items.length, 1);
    assert.equal(archived?.refreshDue, false);
    await service.getAwards("film", 2);
    assert.equal(service.filmSnapshot(2)?.status, "unmatched");
    assert.equal(service.filmSnapshot(2)?.refreshDue, false);
    db.prepare("UPDATE awarddb_entities SET fetched_at = 0 WHERE entity_id = 2").run();
    assert.equal(service.filmSnapshot(2)?.refreshDue, true);
    assert.equal(calls.length, requests + 2);
  } finally { db.close(); }
});
