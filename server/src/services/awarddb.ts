import type { AppDatabase } from "../db.js";
import { config } from "../config.js";
import { awardDbPersonAliases, awardDbPersonOverrides, awardDbWorkOverrides } from "./awarddb-overrides.js";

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
  workIds: string[];
  workRefs: Array<{ id: string; title: string }>;
}

export interface AwardsResult {
  source: "AwardDB";
  awardDbId: string | null;
  url: string | null;
  awards: Award[];
  careerCounts?: Record<string, { win: number; nomination: number }>;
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
  credits?: Array<{ person_id?: string; role?: string }>;
}

interface Detail {
  work?: AwardDbEntity;
  person?: AwardDbEntity;
  recognition?: {
    units?: RecognitionUnit[];
    personal?: { units?: RecognitionUnit[] };
    work_credits?: { units?: RecognitionUnit[] };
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
  const works = (unit.works ?? []).filter((work) => type !== "person" || recipientWorkIds.size === 0 || (work.work_id && recipientWorkIds.has(work.work_id)));
  const workRefs = works.filter((work) => work.work_id && (work.display_title || work.title))
    .map((work) => ({ id: work.work_id as string, title: (work.display_title || work.title) as string }));
  return {
    id: unit.id,
    status: unit.status,
    organization: unit.org_id === "oscars" ? "Academy Awards" : unit.org_id === "cannes" ? "Cannes Film Festival" : unit.org_id,
    category: unit.category?.display_name || unit.category?.name_exact || "Award",
    year: unit.event?.event_year ?? 0,
    context: [...new Set(names.filter((name): name is string => Boolean(name)))].join(", ") || null,
    workIds: [...new Set(works.map((work) => work.work_id).filter((id): id is string => Boolean(id)))],
    workRefs,
  };
}

function isCannesFilmPrizeForDirector(unit: RecognitionUnit): boolean {
  if (unit.org_id !== "cannes" || (unit.status !== "win" && unit.status !== "award")) return false;
  const category = unit.category?.display_name || unit.category?.name_exact || "";
  return /palme d['’]or|\bgrand prix\b/i.test(category);
}

export class AwardDbService {
  private readonly pending = new Map<string, Promise<AwardsResult>>();

  constructor(private readonly db: AppDatabase, private readonly apiKey = config.awarddbApiKey) {}

  filmSnapshot(id: number) {
    const film = this.db.prepare("SELECT year, tmdb_id, tmdb_media_type FROM films WHERE id = ?").get(id) as { year: number; tmdb_id: number | null; tmdb_media_type: string } | undefined;
    if (!film) return null;
    const cache = this.db.prepare("SELECT fetched_at, awarddb_id FROM awarddb_entities WHERE entity_type = 'film' AND entity_id = ?")
      .get(id) as { fetched_at: number; awarddb_id: string | null } | undefined;
    const items = this.db.prepare(`SELECT award_id AS id, status, organization, category, year, context
      FROM awarddb_awards WHERE entity_type = 'film' AND entity_id = ? ORDER BY year DESC, organization, category`).all(id);
    const recent = film.year >= new Date().getUTCFullYear() - 1;
    const overrideId = film.tmdb_media_type === "movie" && film.tmdb_id ? awardDbWorkOverrides[film.tmdb_id] : undefined;
    const mappingChanged = overrideId !== undefined && cache?.awarddb_id !== overrideId;
    const refreshDue = Boolean(this.apiKey && film.tmdb_id && (!cache || mappingChanged || (recent && Date.now() - cache.fetched_at >= 86400000)));
    return {
      items, checkedAt: cache?.fetched_at ?? null, refreshDue,
      status: items.length ? "available" : !cache ? "unchecked" : cache.awarddb_id ? "empty" : "unmatched",
    };
  }

  async getAwards(type: EntityType, id: number, userId?: string): Promise<AwardsResult | null> {
    const result = await this.getRawAwards(type, id);
    if (!result || type !== "person" || !userId) return result;
    const careerCounts: NonNullable<AwardsResult["careerCounts"]> = {};
    for (const award of result.awards) {
      const count = careerCounts[award.organization] ?? { win: 0, nomination: 0 };
      count[award.status === "nomination" ? "nomination" : "win"] += 1;
      careerCounts[award.organization] = count;
    }
    return { ...result, awards: await this.filterRatedPersonAwards(result.awards, userId), careerCounts };
  }

  private async filterRatedPersonAwards(awards: Award[], userId: string): Promise<Award[]> {
    const workIds = [...new Set(awards.flatMap((award) => award.workIds))];
    const rated = new Map<string, string>();
    const ratedByAwardId = this.db.prepare(`SELECT e.awarddb_id AS id, f.title FROM awarddb_entities e
      JOIN films f ON f.id = e.entity_id
      JOIN ratings r ON r.film_id = e.entity_id
      WHERE e.entity_type = 'film' AND e.awarddb_id IS NOT NULL AND r.user_id = ?`)
      .all(userId) as Array<{ id: string; title: string }>;
    for (const row of ratedByAwardId) rated.set(row.id, row.title);
    const matchingRating = this.db.prepare(`SELECT f.title FROM ratings r JOIN films f ON f.id = r.film_id
      WHERE r.user_id = ? AND f.tmdb_media_type = ? AND f.tmdb_id = ? LIMIT 1`);
    const cachedMatch = this.db.prepare("SELECT tmdb_id AS tmdbId, tmdb_media_type AS mediaType FROM awarddb_work_matches WHERE awarddb_work_id = ?");
    const saveMatch = this.db.prepare(`INSERT INTO awarddb_work_matches (awarddb_work_id, tmdb_id, tmdb_media_type, checked_at)
      VALUES (?, ?, ?, ?) ON CONFLICT(awarddb_work_id) DO UPDATE SET
      tmdb_id = excluded.tmdb_id, tmdb_media_type = excluded.tmdb_media_type, checked_at = excluded.checked_at`);
    for (let index = 0; index < workIds.length; index += 4) {
      await Promise.all(workIds.slice(index, index + 4).map(async (workId) => {
        if (rated.has(workId)) return;
        let match = cachedMatch.get(workId) as { tmdbId: number | null; mediaType: "movie" | "tv" | null } | undefined;
        if (!match && this.apiKey) {
          try {
            const detail = await this.request<Detail>(`/works/${encodeURIComponent(workId)}`);
            const work = detail.work;
            const identifier = work?.identifiers?.find((item) => item.id_type === "tmdb" && item.status === "verified");
            match = { tmdbId: identifier ? Number(identifier.value) : null, mediaType: work?.type === "film" ? "movie" : work?.type === "series" ? "tv" : null };
            saveMatch.run(workId, match.tmdbId, match.mediaType, Date.now());
          } catch { return; }
        }
        if (match?.tmdbId && match.mediaType) {
          const film = matchingRating.get(userId, match.mediaType, match.tmdbId) as { title: string } | undefined;
          if (film) rated.set(workId, film.title);
        }
      }));
    }
    return awards.filter((award) => award.workIds.some((workId) => rated.has(workId)))
      .map((award) => ({ ...award, context: award.workRefs.length
        ? [...new Set(award.workRefs.filter((work) => rated.has(work.id)).map((work) => rated.get(work.id) ?? work.title))].join(", ") || null
        : award.context }));
  }

  private async getRawAwards(type: EntityType, id: number): Promise<AwardsResult | null> {
    const entity = type === "film"
      ? this.db.prepare("SELECT title AS name, tmdb_id AS tmdbId, tmdb_media_type AS mediaType, year FROM films WHERE id = ?").get(id) as { name: string; tmdbId: number | null; mediaType: "movie" | "tv"; year: number } | undefined
      : this.db.prepare("SELECT name, id AS tmdbId FROM people WHERE id = ?").get(id) as { name: string; tmdbId: number } | undefined;
    if (!entity) return null;
    const recentFilm = type === "film" && "year" in entity && entity.year >= new Date().getUTCFullYear() - 1;
    const cached = this.db.prepare("SELECT awarddb_id AS awardDbId, source_url AS url, details_version AS detailsVersion FROM awarddb_entities WHERE entity_type = ? AND entity_id = ?")
      .get(type, id) as { awardDbId: string | null; url: string | null; detailsVersion: number } | undefined;
    let cachedResult: AwardsResult | null = null;
    if (cached) {
      const rows = this.db.prepare(`SELECT award_id AS id, status, organization, category, year, context, work_ids_json AS workIdsJson, work_refs_json AS workRefsJson
        FROM awarddb_awards WHERE entity_type = ? AND entity_id = ?
        ORDER BY year DESC, organization, category`).all(type, id) as Array<Omit<Award, "workIds" | "workRefs"> & { workIdsJson: string; workRefsJson: string }>;
      const awards = rows.map(({ workIdsJson, workRefsJson, ...award }) => ({ ...award, workIds: JSON.parse(workIdsJson) as string[], workRefs: JSON.parse(workRefsJson) as Award["workRefs"] }));
      cachedResult = { source: "AwardDB", awardDbId: cached.awardDbId, url: cached.url, awards };
      const overrideId = type === "person" ? awardDbPersonOverrides[id]
        : "mediaType" in entity && entity.mediaType === "movie" && entity.tmdbId ? awardDbWorkOverrides[entity.tmdbId] : undefined;
      if (!recentFilm && cached.detailsVersion >= 8 && (!overrideId || cached.awardDbId === overrideId)) {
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
          VALUES (?, ?, ?, ?, ?, 8) ON CONFLICT(entity_type, entity_id) DO UPDATE SET
          awarddb_id = excluded.awarddb_id, source_url = excluded.source_url, fetched_at = excluded.fetched_at,
          details_version = excluded.details_version`)
          .run(type, id, result.awardDbId, result.url, Date.now());
        this.db.prepare("DELETE FROM awarddb_awards WHERE entity_type = ? AND entity_id = ?").run(type, id);
        const insert = this.db.prepare(`INSERT INTO awarddb_awards
          (entity_type, entity_id, award_id, status, organization, category, year, context, work_ids_json, work_refs_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const award of result.awards) {
          insert.run(type, id, award.id, award.status, award.organization, award.category, award.year, award.context, JSON.stringify(award.workIds), JSON.stringify(award.workRefs));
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
    const overrideId = type === "person" ? awardDbPersonOverrides[tmdbId]
      : mediaType === "movie" ? awardDbWorkOverrides[tmdbId] : undefined;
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
        const awards = (units ?? []).map((unit) => awardFromUnit(unit, type, type === "person" ? entity.id : undefined)).filter((award): award is Award => award !== null);
        if (type === "person") {
          const personDetails = [detail];
          for (const aliasId of awardDbPersonAliases[tmdbId] ?? []) {
            const alias = await this.request<Detail>(`/people/${encodeURIComponent(aliasId)}`);
            if (alias.person?.id === aliasId && alias.person.kind === "person") personDetails.push(alias);
          }
          const directedWorkIds = new Set<string>();
          for (const personDetail of personDetails) {
            const personId = personDetail.person?.id;
            if (!personId) continue;
            if (personId !== entity.id) {
              for (const unit of personDetail.recognition?.personal?.units ?? []) {
                const award = awardFromUnit(unit, "person", personId);
                if (award && !awards.some((existing) => existing.id === award.id)) awards.push(award);
              }
            }
            for (const unit of personDetail.recognition?.work_credits?.units ?? []) {
              if (unit.org_id !== "cannes" || !unit.credits?.some((credit) => credit.person_id === personId && credit.role === "director")) continue;
              for (const work of unit.works ?? []) if (work.work_id) directedWorkIds.add(work.work_id);
            }
          }
          const workIds = [...directedWorkIds];
          for (let index = 0; index < workIds.length; index += 4) {
            const workAwards = await Promise.all(workIds.slice(index, index + 4).map(async (workId) => {
              const workDetail = await this.request<Detail>(`/works/${encodeURIComponent(workId)}`);
              return (workDetail.recognition?.units ?? [])
                .filter(isCannesFilmPrizeForDirector)
                .map((unit) => awardFromUnit({ ...unit, works: unit.works?.filter((work) => work.work_id === workId) }, "person", entity.id))
                .filter((award): award is Award => award !== null);
            }));
            for (const award of workAwards.flat()) {
              if (!awards.some((existing) => existing.id === award.id)) awards.push(award);
            }
          }
        }
        awards.sort((left, right) => right.year - left.year || left.organization.localeCompare(right.organization));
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
