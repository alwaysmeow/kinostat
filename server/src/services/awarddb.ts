import type { AppDatabase } from "../db.js";
import { config } from "../config.js";
import { awardDbWorkOverrides } from "./awarddb-overrides.js";

const baseUrl = "https://awarddb.com/api/v1";
const cacheAgeMs = 7 * 24 * 60 * 60 * 1000;

type EntityType = "film" | "person";
type AwardStatus = "win" | "award" | "nomination";

export interface Award {
  id: string;
  status: AwardStatus;
  organization: string;
  category: string;
  year: number;
}

export interface AwardsResult {
  source: "AwardDB";
  url: string | null;
  awards: Award[];
}

interface SearchHit {
  public_id: string;
  scope_type: string;
  title: string;
  website_url?: string;
}

interface AwardDbEntity {
  id: string;
  type?: string;
  kind?: string;
  url_slug?: string;
  identifiers?: Array<{ id_type: string; status: string; value: string }>;
}

interface RecognitionUnit {
  id: string;
  status: string;
  org_id: string;
  event?: { event_year?: number };
  category?: { display_name?: string; name_exact?: string } | null;
}

interface Detail {
  work?: AwardDbEntity;
  person?: AwardDbEntity;
  recognition?: {
    units?: RecognitionUnit[];
    personal?: { units?: RecognitionUnit[] };
  };
}

function awardFromUnit(unit: RecognitionUnit): Award | null {
  if (unit.status !== "win" && unit.status !== "award" && unit.status !== "nomination") return null;
  return {
    id: unit.id,
    status: unit.status,
    organization: unit.org_id === "oscars" ? "Academy Awards" : unit.org_id === "cannes" ? "Cannes Film Festival" : unit.org_id,
    category: unit.category?.display_name || unit.category?.name_exact || "Award",
    year: unit.event?.event_year ?? 0,
  };
}

export class AwardDbService {
  private readonly pending = new Map<string, Promise<AwardsResult>>();

  constructor(private readonly db: AppDatabase, private readonly apiKey = config.awarddbApiKey) {
    db.exec(`CREATE TABLE IF NOT EXISTS awarddb_cache (
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      result_json TEXT NOT NULL,
      fetched_at INTEGER NOT NULL,
      PRIMARY KEY (entity_type, entity_id)
    )`);
  }

  async getAwards(type: EntityType, id: number): Promise<AwardsResult | null> {
    const entity = type === "film"
      ? this.db.prepare("SELECT title AS name, tmdb_id AS tmdbId FROM films WHERE id = ?").get(id) as { name: string; tmdbId: number | null } | undefined
      : this.db.prepare("SELECT name, id AS tmdbId FROM people WHERE id = ?").get(id) as { name: string; tmdbId: number } | undefined;
    if (!entity) return null;
    if (!this.apiKey) throw new Error("AwardDB key is not configured");
    if (!entity.tmdbId) return { source: "AwardDB", url: null, awards: [] };

    const cached = this.db.prepare("SELECT result_json AS resultJson, fetched_at AS fetchedAt FROM awarddb_cache WHERE entity_type = ? AND entity_id = ?")
      .get(type, id) as { resultJson: string; fetchedAt: number } | undefined;
    if (cached && Date.now() - cached.fetchedAt < cacheAgeMs) {
      const result = JSON.parse(cached.resultJson) as AwardsResult;
      // Recheck earlier negative matches when a verified manual link is added.
      if (result.awards.length || type !== "film" || !awardDbWorkOverrides[entity.tmdbId]) return result;
    }

    const key = `${type}:${id}`;
    const existing = this.pending.get(key);
    if (existing) return existing;
    const request = this.lookup(type, entity.name, entity.tmdbId).then((result) => {
      this.db.prepare(`INSERT INTO awarddb_cache (entity_type, entity_id, result_json, fetched_at)
        VALUES (?, ?, ?, ?) ON CONFLICT(entity_type, entity_id) DO UPDATE SET
        result_json = excluded.result_json, fetched_at = excluded.fetched_at`)
        .run(type, id, JSON.stringify(result), Date.now());
      return result;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, request);
    return request;
  }

  private async lookup(type: EntityType, name: string, tmdbId: number): Promise<AwardsResult> {
    const scope = type === "film" ? "work" : "person";
    const overrideId = type === "film" ? awardDbWorkOverrides[tmdbId] : undefined;
    const search = overrideId
      ? { data: [{ public_id: overrideId, scope_type: "work", title: name }] }
      : await this.request<{ data: SearchHit[] }>(`/search?q=${encodeURIComponent(name)}&scope=${scope}&per_page=20`);
    for (const hit of search.data.filter((item) => item.scope_type === scope).slice(0, 10)) {
      const detail = await this.request<Detail>(`/${type === "film" ? "works" : "people"}/${encodeURIComponent(hit.public_id)}`);
      const entity = type === "film" ? detail.work : detail.person;
      if (!entity || (type === "film" && entity.type !== "film") || (type === "person" && entity.kind !== "person")) continue;
      const verified = entity.identifiers?.some((identifier) =>
        identifier.id_type === "tmdb" && identifier.status === "verified" && identifier.value === String(tmdbId));
      if (!verified && entity.id !== overrideId) continue;

      const units = type === "film" ? detail.recognition?.units : detail.recognition?.personal?.units;
      const awards = (units ?? []).map(awardFromUnit).filter((award): award is Award => award !== null)
        .sort((left, right) => right.year - left.year || left.organization.localeCompare(right.organization));
      const url = hit.website_url?.startsWith("/")
        ? `https://awarddb.com${hit.website_url}`
        : type === "film" && entity.url_slug ? `https://awarddb.com/works/film/${entity.url_slug}` : null;
      return { source: "AwardDB", url, awards };
    }
    return { source: "AwardDB", url: null, awards: [] };
  }

  private async request<T>(path: string): Promise<T> {
    const response = await fetch(`${baseUrl}${path}`, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`AwardDB returned ${response.status}`);
    return response.json() as Promise<T>;
  }
}
