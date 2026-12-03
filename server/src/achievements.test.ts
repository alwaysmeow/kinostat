import assert from "node:assert/strict";
import { it } from "node:test";
import { createDatabase } from "./db.js";
import { getAchievements } from "./services/achievements.js";

it("calculates exploration achievements without using rating values or dates", () => {
  const db = createDatabase(":memory:");
  try {
    db.prepare("INSERT INTO users (id, username) VALUES ('1', 'tester')").run();
    for (const [index, country, genre, year] of [
      [1, "France", "Drama", 1960], [2, "Japan", "Comedy", 1980], [3, "USA", "Thriller", 2000],
    ] as const) {
      db.prepare("INSERT INTO films (id, title, year, letterboxd_uri, countries_json, genres_json) VALUES (?, ?, ?, ?, ?, ?)")
        .run(index, `Film ${index}`, year, `https://letterboxd.com/film/example-${index}/`, JSON.stringify([country]), JSON.stringify([genre]));
      db.prepare("INSERT INTO ratings (user_id, film_id, value, rated_at) VALUES ('1', ?, ?, ?)")
        .run(index, index, `2020-01-0${index}`);
    }
    const before = getAchievements(db, "1");
    assert.equal(before.find(item => item.id === "countries")?.progress, 3);
    assert.ok(!("evidence" in before.find(item => item.id === "countries")!));
    assert.equal(before.find(item => item.id === "films")?.progress, 3);
    assert.deepEqual(before.find(item => item.id === "films")?.thresholds, [100, 500, 1500]);
    assert.deepEqual(before.find(item => item.id === "countries")?.thresholds, [10, 25, 50]);
    assert.equal(before.find(item => item.id === "decades")?.progress, 3);
    db.prepare("UPDATE ratings SET value = 10, rated_at = '2026-12-03'").run();
    assert.deepEqual(getAchievements(db, "1"), before);
  } finally { db.close(); }
});

it("recognizes simple film and credit achievements", () => {
  const db = createDatabase(":memory:");
  try {
    db.prepare("INSERT INTO users (id, username) VALUES ('1', 'tester')").run();
    db.prepare("INSERT INTO people (id, name) VALUES (7, 'Filmmaker')").run();
    for (const [id, year] of [[1, 1900], [2, 2000], [3, 2000]]) {
      db.prepare("INSERT INTO films (id, title, year, letterboxd_uri, genres_json) VALUES (?, 'Example', ?, ?, '[\"Drama\"]')")
        .run(id, year, `https://letterboxd.com/film/example-${id}/`);
      db.prepare("INSERT INTO ratings (user_id, film_id, value) VALUES ('1', ?, 5)").run(id);
      for (const role of id === 1 ? ["director", "writer", "actor"] : ["director"]) {
        db.prepare("INSERT INTO film_people (film_id, person_id, role) VALUES (?, 7, ?)").run(id, role);
      }
    }
    const earned = new Set(getAchievements(db, "1").filter(item => item.progress >= (item.thresholds[0] ?? Infinity)).map(item => item.id));
    for (const id of ["century-apart", "deja-vu", "silent-era", "one-man-band", "double-feature"]) {
      assert.ok(earned.has(id), `${id} should be earned`);
    }
    assert.ok(!earned.has("alter-ego"), "acting and directing in the same film does not count");
    db.prepare("INSERT INTO people (id, name) VALUES (8, 'Other Filmmaker')").run();
    db.prepare("INSERT INTO people (id, name) VALUES (9, 'Third Filmmaker')").run();
    for (const [filmId, personId, role] of [
      [2, 8, "director"], [2, 9, "actor"], [3, 9, "director"], [3, 8, "actor"],
      [2, 7, "writer"], [2, 7, "composer"], [2, 7, "cinematographer"],
      [3, 7, "writer"], [3, 7, "composer"], [3, 7, "cinematographer"],
    ] as const) {
      db.prepare("INSERT INTO film_people (film_id, person_id, role) VALUES (?, ?, ?)").run(filmId, personId, role);
    }
    db.prepare("INSERT INTO films (id, title, year, letterboxd_uri, genres_json) VALUES (4, 'Fourth', 2001, 'https://letterboxd.com/film/fourth/', '[\"Drama\"]')").run();
    db.prepare("INSERT INTO ratings (user_id, film_id, value) VALUES ('1', 4, 5)").run();
    db.prepare("INSERT INTO film_people (film_id, person_id, role) VALUES (4, 7, 'actor')").run();
    assert.equal(getAchievements(db, "1").find(item => item.id === "the-reunion")?.progress, 0,
      "one shared director with extra directors on one film is insufficient");
    db.prepare("INSERT INTO films (id, title, year, letterboxd_uri, genres_json) VALUES (5, 'Fifth', 2002, 'https://letterboxd.com/film/fifth/', '[\"Drama\"]')").run();
    db.prepare("INSERT INTO ratings (user_id, film_id, value) VALUES ('1', 5, 5)").run();
    for (const [personId, role] of [[7, "director"], [9, "director"], [7, "writer"], [7, "composer"], [7, "cinematographer"]] as const) {
      db.prepare("INSERT INTO film_people (film_id, person_id, role) VALUES (5, ?, ?)").run(personId, role);
    }
    const expanded = getAchievements(db, "1");
    assert.ok(expanded.some(item => item.id === "alter-ego" && item.progress === 1));
    assert.ok(expanded.some(item => item.id === "role-reversal" && item.progress === 1));
    assert.ok(expanded.some(item => item.id === "the-reunion" && item.progress === 1));
    const centuryEvidence = expanded.find(item => item.id === "century-apart");
    const bandEvidence = expanded.find(item => item.id === "one-man-band");
    assert.equal(centuryEvidence && "evidence" in centuryEvidence ? centuryEvidence.evidence.length : 0, 2);
    assert.equal(bandEvidence && "evidence" in bandEvidence ? bandEvidence.evidence[0]?.label : null, "Director, writer and actor: Filmmaker");
  } finally { db.close(); }
});

it("does not award crew achievements for animation", () => {
  const db = createDatabase(":memory:");
  try {
    db.prepare("INSERT INTO users (id, username) VALUES ('1', 'tester')").run();
    db.prepare("INSERT INTO people (id, name) VALUES (7, 'Animator')").run();
    db.prepare("INSERT INTO films (id, title, year, letterboxd_uri, genres_json) VALUES (1, 'Animated', 2000, 'https://letterboxd.com/film/animated/', '[\"Animation\"]')").run();
    db.prepare("INSERT INTO ratings (user_id, film_id, value) VALUES ('1', 1, 5)").run();
    for (const role of ["director", "writer", "actor"]) {
      db.prepare("INSERT INTO film_people (film_id, person_id, role) VALUES (1, 7, ?)").run(role);
    }
    assert.equal(getAchievements(db, "1").find(item => item.id === "one-man-band")?.progress, 0);
    db.prepare("UPDATE films SET genres_json = '[\"Drama\"]' WHERE id = 1").run();
    assert.equal(getAchievements(db, "1").find(item => item.id === "one-man-band")?.progress, 1);
  } finally { db.close(); }
});

it("requires exactly a century between release years", () => {
  const db = createDatabase(":memory:");
  try {
    db.prepare("INSERT INTO users (id, username) VALUES ('1', 'tester')").run();
    for (const [id, year] of [[1, 1900], [2, 2001]]) {
      db.prepare("INSERT INTO films (id, title, year, letterboxd_uri) VALUES (?, ?, ?, ?)")
        .run(id, `Film ${id}`, year, `https://letterboxd.com/film/century-${id}/`);
      db.prepare("INSERT INTO ratings (user_id, film_id, value) VALUES ('1', ?, 5)").run(id);
    }
    assert.equal(getAchievements(db, "1").find(item => item.id === "century-apart")?.progress, 0);
    db.prepare("UPDATE films SET year = 2000 WHERE id = 2").run();
    const result = getAchievements(db, "1").find(item => item.id === "century-apart");
    assert.equal(result?.progress, 1);
    assert.equal(result && "evidence" in result ? result.evidence.length : 0, 2);
  } finally { db.close(); }
});
