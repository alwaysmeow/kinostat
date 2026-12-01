export interface Vote {
    alt: string,
    title: string,
    year: number,
    type: string,
    filmId: number,
    value: number,
    [key: string]: any,
}

export interface Film {
    actors: Person[],
    countries: string[],
    directors: Person[],
    genres: string[],
    id: number,
    posterBaseUrl: string,
    [key: string]: any,
}

export interface Person {
    name: string,
    id: number,
    films: number[],
    [key: string]: any,
}

export interface FilmAttribute {
    name: string
    films: number[],
    averageVote: number,
}

export enum SortOrder {
    Ascending = 'asc',
    Descending = 'desc',
}

export interface SortType {
    order: SortOrder,
    attribute: string,
    title: string,
    type: string,
}

export interface iToolbar {
    searchLine: string,
    compareFunction?: (a: any, b: any) => number,
    filterFunction?: (item: any) => boolean,
}

export enum InfoTabStatus {
    None = "none",
    Filter = "filter",
    Film = "film",
    FilmList = "film-list",
    Director = "director",
    Actor = "actor",
    Writer = "writer",
    Cinematographer = "cinematographer",
    Composer = "composer",
}

export interface FilmListSelection {
    title: string;
    filmIds: number[];
}

export const PERSON_ROLES = ["actor", "director", "writer", "cinematographer", "composer"] as const;
export type PersonRole = typeof PERSON_ROLES[number];

export enum TabIndex {
    Votes = 0,
    People = 1,
    Countries = 2,
    Genres = 3,
    Years = 4,
};

export interface iFilters {
    selectedVoteValues: boolean[],
    filmYearRange: number[],

    directorVoteRange: number[],
    directorFilmCountRange: number[],
    directorBirthYearRange: number[],

    actorVoteRange: number[],
    actorFilmCountRange: number[],
    actorBirthYearRange: number[],
}
