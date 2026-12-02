import { defineStore } from "pinia";
import { PERSON_ROLES, type PersonRole, type iFilters } from "../common/types";
import {
    CURRENT_YEAR,
    DEFAULT_MAX_ACTOR_FILMS,
    DEFAULT_MAX_DIRECTOR_FILMS,
    startupFilters,
    THE_ARRIVAL_OF_THE_TRAIN_YEAR,
} from "../common/const";

interface FilterStore {
    earliestFilmYear: number;
    maxPersonFilms: Record<PersonRole, number>;
    filters: iFilters;
}

const useFilters = defineStore("filters", {
    state: (): FilterStore => ({
        earliestFilmYear: THE_ARRIVAL_OF_THE_TRAIN_YEAR,
        maxPersonFilms: {
            actor: DEFAULT_MAX_ACTOR_FILMS,
            director: DEFAULT_MAX_DIRECTOR_FILMS,
            writer: DEFAULT_MAX_DIRECTOR_FILMS,
            cinematographer: DEFAULT_MAX_DIRECTOR_FILMS,
            composer: DEFAULT_MAX_DIRECTOR_FILMS,
        },
        filters: startupFilters(),
    }),
    actions: {
        defaultFilters(): iFilters {
            const filters = startupFilters();
            filters.filmYearRange = [this.earliestFilmYear, CURRENT_YEAR];
            for (const role of PERSON_ROLES) {
                filters.personFilmCountRanges[role] = [1, this.maxPersonFilms[role]];
            }
            return filters;
        },
        setDefaultFilters() {
            this.filters = this.defaultFilters();
        },
        setMaxPersonFilms(role: PersonRole, maximum: number) {
            const previousMaximum = this.maxPersonFilms[role];
            if (maximum <= previousMaximum) return;
            this.maxPersonFilms[role] = maximum;
            if (this.filters.personFilmCountRanges[role][1] === previousMaximum) {
                this.filters.personFilmCountRanges[role][1] = maximum;
            }
        },
        setFilters(filters: iFilters) {
            this.copyFilters(filters, this.filters);
        },
        fetchFilters(filters: iFilters) {
            this.copyFilters(this.filters, filters);
        },
        copyFilters(source: iFilters, target: iFilters) {
            target.selectedVoteValues = [...source.selectedVoteValues];
            target.filmYearRange = [...source.filmYearRange];
            for (const role of PERSON_ROLES) {
                target.personVoteRanges[role] = [...source.personVoteRanges[role]];
                target.personFilmCountRanges[role] = [...source.personFilmCountRanges[role]];
                target.personAdditionalRoles[role] = [...source.personAdditionalRoles[role]];
                target.personGender[role] = source.personGender[role];
            }
        },
    },
});

export default useFilters;
