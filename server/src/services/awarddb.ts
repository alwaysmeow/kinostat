import type { AppDatabase } from "../db.js";
import { config } from "../config.js";
import { awardDbWorkOverrides } from "./awarddb-overrides.js";

const baseUrl = "https://awarddb.com/api/v1";

type EntityType = "film" | "person";
type AwardStatus = "win" | "award" | "nomination";

export interface Award {
  id: string;
  status: AwardStatus;
  organization: string;
  category: string;
  year: number;
  context: string | null;
}

export interface AwardsResult {
  source: "AwardDB";
  awardDbId: string | null;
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
  works?: Array<{ display_title?: string; title?: string; role?: string; work_id?: string }>;
  recipients?: Array<{ display_name?: string; name?: string; kind?: string; person_id?: string; work_id?: string | null }>;
}

interface Detail {
  work?: AwardDbEntity;
  person?: AwardDbEntity;
  recognition?: {
    units?: RecognitionUnit[];
    personal?: { units?: RecognitionUnit[] };
  };
}

function awardFromUnit(unit: RecognitionUnit, type: EntityType, personId?: string): Award | null {
  if (unit.status !== "win" && unit.status !== "award" && unit.status !== "nomination") return null;
  const recipientWorkIds = type === "person"
    ? new Set((unit.recipients ?? []).filter((recipient) => recipient.person_id === personId && recipient.work_id).map((recipient) => recipient.work_id as string))
    : new Set<string>();
  const names = type === "person"
    ? (unit.works ?? []).filter((work) => recipientWorkIds.size === 0 || (work.work_id && recipientWorkIds.has(work.work_id))).map((work) => work.display_title || work.title)
    : (unit.recipients ?? []).filter((recipient) => recipient.kind === "person").map((recipient) => recipient.display_name || recipient.name);
  return {
    id: unit.id,
    status: unit.status,
    organization: unit.org_id === "oscars" ? "Academy Awards" : unit.org_id === "cannes" ? "Cannes Film Festival" : unit.org_id,
    category: unit.category?.display_name || unit.category?.name_exact || "Award",
    year: unit.event?.event_year ?? 0,
    context: [...new Set(names.filter((name): name is string => Boolean(name)))].join(", ") || null,
  };
}

export class AwardDbService {
  private readonly pending = new Map<string, Promise<AwardsResult>>();

  constructor(private readonly db: AppDatabase, private readonly apiKey = config.awarddbApiKey) {}

  async getAwards(type: EntityType, id: number): Promise<AwardsResult | null> {
    const entity = type === "film"
      ? this.db.prepare("SELECT title AS name, tmdb_id AS tmdbId, tmdb_media_type AS mediaType, year FROM films WHERE id = ?").get(id) as { name: string; tmdbId: number | null; mediaType: "movie" | "tv"; year: number } | undefined
      : this.db.prepare("SELECT name, id AS tmdbId FROM people WHERE id = ?").get(id) as { name: string; tmdbId: number } | undefined;
    if (!entity) return null;
    const recentFilm = type === "film" && "year" in entity && entity.year >= new Date().getUTCFullYear() - 1;
    const cached = this.db.prepare("SELECT awarddb_id AS awardDbId, source_url AS url, details_version AS detailsVersion FROM awarddb_entities WHERE entity_type = ? AND entity_id = ?")
      .get(type, id) as { awardDbId: string | null; url: string | null; detailsVersion: number } | undefined;
    let cachedResult: AwardsResult | null = null;
    if (cached) {
      const awards = this.db.prepare(`SELECT award_id AS id, status, organization, category, year, context
        FROM awarddb_awards WHERE entity_type = ? AND entity_id = ?
        ORDER BY year DESC, organization, category`).all(type, id) as Award[];
      cachedResult = { source: "AwardDB", awardDbId: cached.awardDbId, url: cached.url, awards };
      const overrideId = type === "film" && "mediaType" in entity && entity.mediaType === "movie" && entity.tmdbId
        ? awardDbWorkOverrides[entity.tmdbId] : undefined;
      // Only retry an earlier empty result when a new manual match is available.
      if (!recentFilm && cached.detailsVersion >= 3 && (awards.length || !overrideId || cached.awardDbId === overrideId)) {
        return cachedResult;
      }
    }
    if (!entity.tmdbId) return cachedResult ?? { source: "AwardDB", awardDbId: null, url: null, awards: [] };
    if (!this.apiKey) {
      if (cachedResult) return cachedResult;
      throw new Error("AwardDB key is not configured");
    }

    const key = `${type}:${id}`;
    const existing = this.pending.get(key);
    if (existing) return existing;
    const legacySlug = cached?.url?.match(type === "film"
      ? /^https:\/\/awarddb\.com\/works\/(?:film|series)\/([^/?#]+)\/?$/
      : /^https:\/\/awarddb\.com\/people\/([^/?#]+)\/?$/)?.[1];
    const request = this.lookup(type, entity.name, entity.tmdbId, "mediaType" in entity ? entity.mediaType : undefined, cached?.awardDbId ?? legacySlug).then((result) => {
      const current = type === "film"
        ? this.db.prepare("SELECT tmdb_id AS tmdbId, tmdb_media_type AS mediaType FROM films WHERE id = ?").get(id) as { tmdbId: number | null; mediaType: "movie" | "tv" } | undefined
        : this.db.prepare("SELECT id AS tmdbId FROM people WHERE id = ?").get(id) as { tmdbId: number } | undefined;
      if (!current || current.tmdbId !== entity.tmdbId || ("mediaType" in entity && "mediaType" in current && current.mediaType !== entity.mediaType)) {
        return { source: "AwardDB" as const, awardDbId: null, url: null, awards: [] };
      }
      if (!result.awardDbId && cachedResult?.awards.length) return cachedResult;
      this.db.transaction(() => {
        this.db.prepare(`INSERT INTO awarddb_entities (entity_type, entity_id, awarddb_id, source_url, fetched_at, details_version)
          VALUES (?, ?, ?, ?, ?, 3) ON CONFLICT(entity_type, entity_id) DO UPDATE SET
          awarddb_id = excluded.awarddb_id, source_url = excluded.source_url, fetched_at = excluded.fetched_at,
          details_version = excluded.details_version`)
          .run(type, id, result.awardDbId, result.url, Date.now());
        this.db.prepare("DELETE FROM awarddb_awards WHERE entity_type = ? AND entity_id = ?").run(type, id);
        const insert = this.db.prepare(`INSERT INTO awarddb_awards
          (entity_type, entity_id, award_id, status, organization, category, year, context)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const award of result.awards) {
          insert.run(type, id, award.id, award.status, award.organization, award.category, award.year, award.context);
        }
        if (type === "film") {
          this.db.prepare("UPDATE films SET awarddb_has_awards = ? WHERE id = ?")
            .run(result.awardDbId ? (result.awards.length > 0 ? 1 : 0) : null, id);
        }
      })();
      return result;
    }).catch((error) => {
      if (cachedResult) return cachedResult;
      throw error;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, request);
    return request;
  }

  private async lookup(type: EntityType, name: string, tmdbId: number, mediaType?: "movie" | "tv", knownId?: string): Promise<AwardsResult> {
    const scope = type === "film" ? "work" : "person";
    const overrideId = type === "film" && mediaType === "movie" ? awardDbWorkOverrides[tmdbId] : undefined;
    const directId = overrideId ?? knownId;
    const resolve = async (hits: SearchHit[]): Promise<AwardsResult | null> => {
      for (const hit of hits.filter((item) => item.scope_type === scope).slice(0, 20)) {
        let detail: Detail;
        try {
          detail = await this.request<Detail>(`/${type === "film" ? "works" : "people"}/${encodeURIComponent(hit.public_id)}`);
        } catch (error) {
          if (error instanceof Error && error.message === "AwardDB returned 404") continue;
          throw error;
        }
        const entity = type === "film" ? detail.work : detail.person;
        if (!entity || (type === "film" && entity.type !== (mediaType === "tv" ? "series" : "film")) || (type === "person" && entity.kind !== "person")) continue;
        const verified = entity.identifiers?.some((identifier) =>
          identifier.id_type === "tmdb" && identifier.status === "verified" && identifier.value === String(tmdbId));
        if (!verified && entity.id !== overrideId) continue;

        const units = type === "film" ? detail.recognition?.units : detail.recognition?.personal?.units;
        const awards = (units ?? []).map((unit) => awardFromUnit(unit, type, type === "person" ? entity.id : undefined)).filter((award): award is Award => award !== null)
          .sort((left, right) => right.year - left.year || left.organization.localeCompare(right.organization));
        const url = hit.website_url?.startsWith("/")
          ? `https://awarddb.com${hit.website_url}`
          : type === "film" && entity.url_slug ? `https://awarddb.com/works/film/${entity.url_slug}` : null;
        return { source: "AwardDB", awardDbId: entity.id, url, awards };
      }
      return null;
    };
    if (directId) {
      const direct = await resolve([{ public_id: directId, scope_type: scope, title: name }]);
      if (direct) return direct;
    }
    const search = await this.request<{ data: SearchHit[] }>(`/search?q=${encodeURIComponent(name)}&scope=${scope}&per_page=20`);
    const found = await resolve(search.data.filter((hit) => hit.public_id !== directId));
    if (found) return found;
    return { source: "AwardDB", awardDbId: null, url: null, awards: [] };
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
