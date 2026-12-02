export interface PersonSummary {
  id: number;
  name: string;
  originalName?: string;
  roleDetails?: string;
  profilePath?: string | null;
  gender?: number | null;
}

export const PERSON_ROLES = ["actor", "director", "writer", "cinematographer", "composer"] as const;
export type PersonRole = typeof PERSON_ROLES[number];

export interface FilmPerson extends PersonSummary {
  role: PersonRole;
}

export interface FilmRow {
  id: number;
  tmdb_id: number | null;
  tmdb_media_type: "movie" | "tv";
  title: string;
  year: number;
  letterboxd_uri: string;
  poster_base_url: string | null;
  countries_json: string;
  genres_json: string;
  enriched_at: string | null;
  awarddb_has_awards: 0 | 1 | null;
}

export interface VoteRow extends FilmRow {
  value: number;
  rated_at: string | null;
  watched_at: string | null;
  effective_date: string | null;
}

export const parseJson = <T>(value: string): T => JSON.parse(value) as T;
