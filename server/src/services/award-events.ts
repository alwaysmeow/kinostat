import type { AppDatabase } from "../db.js";

const baseUrl = "https://awarddb.com/api/v1";
type Organization = "oscars" | "cannes";
type Role = "actor" | "director" | "writer" | "cinematographer" | "composer";
type Event = { id: string; event_year?: number; eligibility_label?: string; name?: string; display_name?: string; notes?: string };
type Unit = { id: string; status: string; works?: Array<{ work_id?: string; title?: string; display_title?: string; role?: string }>;
  recipients?: Array<{ kind?: string; person_id?: string; display_name?: string; name?: string }> };
type CategoryResult = { category?: { name_exact?: string; display_name?: string }; units?: Unit[] };

function normalized(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function isPersonalCategory(name: string) {
  return /directing|director|actor|actress|acting|performance|screenplay|writing|cinematograph|camera|original score|original song|music|composer/i.test(name);
}

function categoryRole(name: string): Role | null {
  if (!isPersonalCategory(name)) return null;
  if (/directing|director/i.test(name)) return "director";
  if (/actor|actress|acting|performance/i.test(name)) return "actor";
  if (/screenplay|writing/i.test(name)) return "writer";
  if (/cinematograph|camera/i.test(name)) return "cinematographer";
  if (/original score|original song|music|composer/i.test(name)) return "composer";
  return null;
}

export class AwardEventsService {
  private readonly cache = new Map<string, { until: number; value: unknown }>();

  constructor(private readonly db: AppDatabase, private readonly apiKey: string) {}

  private async request<T>(path: string): Promise<T> {
    const cached = this.cache.get(path);
    if (cached && cached.until > Date.now()) return cached.value as T;
    const response = await fetch(`${baseUrl}${path}`, {
      headers: { Authorization: `Bearer ${this.apiKey}` }, signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`AwardDB returned ${response.status}`);
    const value = await response.json() as T;
    this.cache.set(path, { value, until: Date.now() + 60 * 60 * 1000 });
    return value;
  }

  async get(organization: Organization, year: number, userId: string) {
    if (!this.apiKey) throw new Error("AwardDB key is not configured");
    const listing = await this.request<{ data: Event[] }>(`/organizations/${organization}/events?year=${year}&facet=held`);
    const event = listing.data.find((item) => item.event_year === year) ?? listing.data[0];
    if (!event) return { event: null, categories: [] };
    const result = await this.request<{ results: CategoryResult[] }>(`/events/${encodeURIComponent(event.id)}/results`);
    const rated = this.db.prepare(`SELECT f.id, f.title, f.year, r.value, e.awarddb_id AS awardDbId
      FROM ratings r JOIN films f ON f.id = r.film_id
      LEFT JOIN awarddb_entities e ON e.entity_type = 'film' AND e.entity_id = f.id
      WHERE r.user_id = ?`).all(userId) as Array<{ id: number; title: string; year: number; value: number; awardDbId: string | null }>;
    const byId = new Map(rated.filter((film) => film.awardDbId).map((film) => [film.awardDbId, film]));
    const byTitle = new Map<string, typeof rated>();
    for (const film of rated) {
      const key = normalized(film.title);
      byTitle.set(key, [...(byTitle.get(key) ?? []), film]);
    }
    const credited = this.db.prepare(`SELECT DISTINCT p.id, p.name, p.original_name AS originalName,
      fp.role, e.awarddb_id AS awardDbId
      FROM film_people fp JOIN people p ON p.id = fp.person_id
      JOIN ratings r ON r.film_id = fp.film_id
      LEFT JOIN awarddb_entities e ON e.entity_type = 'person' AND e.entity_id = p.id
      WHERE r.user_id = ?`).all(userId) as Array<{ id: number; name: string; originalName: string | null; role: Role; awardDbId: string | null }>;
    const peopleByAwardId = new Map(credited.filter((person) => person.awardDbId).map((person) => [`${person.role}:${person.awardDbId}`, person]));
    const peopleByName = new Map<string, typeof credited>();
    for (const person of credited) {
      for (const name of new Set([person.name, person.originalName].filter((value): value is string => Boolean(value)))) {
        const key = `${person.role}:${normalized(name)}`;
        const matches = peopleByName.get(key) ?? [];
        if (!matches.some((match) => match.id === person.id)) peopleByName.set(key, [...matches, person]);
      }
    }
    const categories = (result.results ?? []).map((entry) => ({
      name: entry.category?.display_name || entry.category?.name_exact || "Award",
      units: (entry.units ?? []).filter((unit) => ["win", "award", "nomination"].includes(unit.status)).map((unit) => ({
        id: unit.id, status: unit.status,
        recipients: (() => {
          const role = categoryRole(entry.category?.display_name || entry.category?.name_exact || "");
          if (!role) return [];
          return (unit.recipients ?? []).filter((person) => person.kind === "person").map((person) => {
            const name = person.display_name || person.name || "Unknown person";
            const byName = peopleByName.get(`${role}:${normalized(name)}`) ?? [];
            const match = (person.person_id && peopleByAwardId.get(`${role}:${person.person_id}`)) || (byName.length === 1 ? byName[0] : undefined);
            return { name, personId: match?.id ?? null, role };
          });
        })(),
        works: (unit.works ?? []).filter((work) => work.role !== "related").map((work) => {
          const title = work.display_title || work.title || "Unknown film";
          const candidate = byTitle.get(normalized(title)) ?? [];
          const film = (work.work_id && byId.get(work.work_id)) ||
            (candidate.length === 1 && candidate[0] && Math.abs(candidate[0].year - (year - (organization === "oscars" ? 1 : 0))) <= 1 ? candidate[0] : undefined);
          return { title, filmId: film?.id ?? null, rating: film?.value ?? null };
        }),
      })).filter((unit) => unit.works.length),
    })).filter((category) => category.units.length);
    return {
      event: {
        id: event.id,
        name: event.display_name || event.name || `${organization} ${year}`,
        year,
        eligibilityLabel: event.eligibility_label ?? null,
        notes: event.notes ?? null,
        sourceUrl: organization === "cannes" ? `https://www.festival-cannes.com/en/retrospective/${year}/palmares/` : null,
      },
      categories,
    };
  }
}
