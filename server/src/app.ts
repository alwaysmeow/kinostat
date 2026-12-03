import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { AppDatabase } from "./db.js";
import { config } from "./config.js";
import { syncLetterboxd } from "./services/letterboxd-sync.js";
import { importLetterboxd } from "./services/letterboxd-import.js";
import { LibraryService } from "./services/library.js";
import { getAchievements } from "./services/achievements.js";
import { AwardDbService } from "./services/awarddb.js";
import { AwardEventsService } from "./services/award-events.js";
import { PERSON_ROLES } from "./types.js";

const userQuery = z.object({ user_id: z.string().min(1) });
const personObjectQuery = z.object({
  type: z.literal("person"),
  id: z.coerce.number().int().positive(),
  user_id: z.string().min(1),
  role: z.enum(PERSON_ROLES),
});
const peopleQuery = userQuery.extend({ role: z.enum(PERSON_ROLES) });
const personRolesQuery = userQuery.extend({ id: z.coerce.number().int().positive() });
const awardsQuery = z.object({ type: z.enum(["film", "person"]), id: z.coerce.number().int().positive(), user_id: z.string().min(1).optional() });

export function createApp(db: AppDatabase) {
  const app = express();
  const library = new LibraryService(db);
  const awardDb = new AwardDbService(db);
  const awardEvents = new AwardEventsService(db, config.awarddbApiKey);
  const importHandler: express.RequestHandler[] = [
    express.raw({ type: ["application/zip", "application/octet-stream"], limit: "100mb" }),
    async (request, response) => {
      const rawUsername = request.params.username;
      const suppliedUsername = typeof rawUsername === "string"
        ? rawUsername.trim().replace(/^@/, "").toLocaleLowerCase()
        : undefined;
      if (suppliedUsername && !/^[a-z0-9_]+$/.test(suppliedUsername)) return response.status(400).json({ error: "invalid Letterboxd username" });
      if (!Buffer.isBuffer(request.body) || request.body.length === 0) return response.status(400).json({ error: "ZIP archive is required" });

      const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kinostat-import-"));
      const archive = path.join(directory, "letterboxd-export.zip");
      try {
        fs.writeFileSync(archive, request.body);
        const result = await importLetterboxd(db, {
          source: archive,
          userId: suppliedUsername,
          username: suppliedUsername,
          enrich: Boolean(config.tmdbApiKey) && process.env.NODE_ENV !== "test",
        });
        return response.json(result);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Letterboxd import failed";
        return response.status(400).json({ error: message });
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    },
  ];
  app.post("/api/import", ...importHandler);
  app.post("/api/import/:username", ...importHandler);
  app.use(express.json());

  app.get("/api/health", (_request, response) => response.json({ status: "ok" }));

  app.post("/api/sync/:username", async (request, response) => {
    try {
      const result = await syncLetterboxd(db, {
        username: request.params.username,
        enrich: Boolean(config.tmdbApiKey),
      });
      return response.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Letterboxd sync failed";
      return response.status(502).json({ error: message });
    }
  });

  app.get("/api/users/:userId/ratings", (req, res) => res.json(library.getRatings(req.params.userId)));
  app.get("/api/users/:userId/achievements", (req, res) => res.json(getAchievements(db, req.params.userId)));

  app.get("/api/films/:id", (req, res) => {
    const id = Number(req.params.id);
    const film = library.getFilm(id);
    if (!film) return res.status(404).json({ error: "film not found" });
    return res.json({ ...film, awards: awardDb.filmSnapshot(id) });
  });

  app.post("/api/films/:id/awards/refresh", async (req, res) => {
    const id = Number(req.params.id);
    const snapshot = awardDb.filmSnapshot(id);
    if (!snapshot) return res.status(404).json({ error: "film not found" });
    if (!snapshot.refreshDue) return res.json(snapshot);
    try {
      await awardDb.getAwards("film", id);
      return res.json(awardDb.filmSnapshot(id));
    } catch {
      return res.status(502).json({ error: "AwardDB unavailable" });
    }
  });

  app.get("/api/awards", async (request, response) => {
    const query = awardsQuery.safeParse(request.query);
    if (!query.success) return response.status(400).json({ error: "valid type and id are necessary" });
    if (query.data.type === "person" && !query.data.user_id) return response.status(400).json({ error: "user_id is necessary for person awards" });
    try {
      const result = await awardDb.getAwards(query.data.type, query.data.id, query.data.user_id);
      return result ? response.json(result) : response.status(404).json({ error: "entity not found" });
    } catch (error) {
      if (!config.awarddbApiKey) return response.status(503).json({ error: "AwardDB is not configured" });
      console.error("AwardDB request failed", error);
      return response.status(502).json({ error: "Awards are temporarily unavailable" });
    }
  });

  app.get("/api/award-events", async (request, response) => {
    const query = z.object({ organization: z.enum(["oscars", "cannes"]), year: z.coerce.number().int().min(1929).max(2100), user_id: z.string().min(1) }).safeParse(request.query);
    if (!query.success) return response.status(400).json({ error: "valid organization, year and user_id are necessary" });
    try {
      return response.json(await awardEvents.get(query.data.organization, query.data.year, query.data.user_id));
    } catch (error) {
      console.error("AwardDB event request failed", error);
      return response.status(config.awarddbApiKey ? 502 : 503).json({ error: config.awarddbApiKey ? "Awards are temporarily unavailable" : "AwardDB is not configured" });
    }
  });

  app.get("/api/object", (request, response) => {
    const personQuery = personObjectQuery.safeParse(request.query);
    if (!personQuery.success) return response.status(400).json({ error: "person lookup requires user_id and a supported role" });
    const person = library.getPerson(personQuery.data.user_id, personQuery.data.id, personQuery.data.role);
    return person ? response.json({ person }) : response.status(404).json({ error: "person not found" });
  });

  app.get("/api/people", (request, response) => {
    const query = peopleQuery.safeParse(request.query);
    if (!query.success) return response.status(400).json({ error: "user_id and a supported role are necessary" });
    return response.json(library.getPeople(query.data.user_id, query.data.role));
  });
  app.get("/api/person-roles", (request, response) => {
    const query = personRolesQuery.safeParse(request.query);
    if (!query.success) return response.status(400).json({ error: "user_id and person id are necessary" });
    return response.json(library.getPersonRoles(query.data.user_id, query.data.id));
  });
  app.get("/api/countries", userHandler((service, id) => service.getAttributes(id, "countries_json"), library));
  app.get("/api/genres", userHandler((service, id) => service.getAttributes(id, "genres_json"), library));

  return app;
}

function userHandler(
  action: (library: LibraryService, userId: string) => unknown,
  library: LibraryService,
): express.RequestHandler {
  return (request, response) => {
    const query = userQuery.safeParse(request.query);
    if (!query.success) return response.status(400).json({ error: "user_id is necessary" });
    return response.json(action(library, query.data.user_id));
  };
}
