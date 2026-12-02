import type { iFilters } from "./types";

export const CURRENT_YEAR = (new Date()).getFullYear();
export const THE_ARRIVAL_OF_THE_TRAIN_YEAR = 1895;
export const AUGUSTE_LUMIERE_BIRTH_YEAR = 1862;

export const DEFAULT_MAX_DIRECTOR_FILMS = 10;
export const DEFAULT_MAX_ACTOR_FILMS = 20;

export const startupFilters = (): iFilters => ({
    selectedVoteValues: Array(10).fill(true),
    filmYearRange: [THE_ARRIVAL_OF_THE_TRAIN_YEAR, CURRENT_YEAR],
    personVoteRanges: {
        actor: [1, 10], director: [1, 10], writer: [1, 10],
        cinematographer: [1, 10], composer: [1, 10],
    },
    personFilmCountRanges: {
        actor: [1, DEFAULT_MAX_ACTOR_FILMS],
        director: [1, DEFAULT_MAX_DIRECTOR_FILMS],
        writer: [1, DEFAULT_MAX_DIRECTOR_FILMS],
        cinematographer: [1, DEFAULT_MAX_DIRECTOR_FILMS],
        composer: [1, DEFAULT_MAX_DIRECTOR_FILMS],
    },
    personAdditionalRoles: {
        actor: [], director: [], writer: [], cinematographer: [], composer: [],
    },
    personGender: {
        actor: null, director: null, writer: null, cinematographer: null, composer: null,
    },
});
