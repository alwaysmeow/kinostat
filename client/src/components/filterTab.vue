<template>
    <div class="filter-tab">
        <h2>Filters</h2>

        <div v-if="isTab(TabIndex.Votes)" class="filter-tab-content">
            <div class="filter-vote-value-picker">
                <div class="filter-vote-value-picker-grid">
                    <div
                        v-for="index in filterParams.selectedVoteValues.map(
                            (_, i) => i
                        )"
                        :class="[
                            'filter-vote-value-circle',
                            `vote-value-${index + 1}`,
                            cssValueSelectedClass(index),
                        ]"
                        @click="handleValueClick(index)"
                        @dblclick.stop="handleValueDoubleClick(index)"
                    >
                        {{ index + 1 }}
                    </div>
                </div>
            </div>

            <!-- <filter-slider
                v-model="filterParams.filmYearRange"
                label="Release year"
                :min="earliestFilmYear"
                :max="currentYear"
                :step="1"
            ></filter-slider> -->

            <filter-year-slider
                v-model="filterParams.filmYearRange"
                label="Release year"
                :min="earliestFilmYear"
                :max="currentYear"
                :step="1"
            ></filter-year-slider>
        </div>

        <div v-if="isTab(TabIndex.People) && $props.peopleRole === 'director'" class="filter-tab-content">
            <filter-slider
                v-model="filterParams.directorVoteRange"
                label="Average rating"
                :step="0.1"
            ></filter-slider>

            <filter-slider
                v-model="filterParams.directorFilmCountRange"
                label="Rated films"
            ></filter-slider>

            <!-- Commented due to Issue #1
            <filter-slider
                v-model="filterParams.directorBirthYearRange"
                label="Birth year"
                :min="minDirectorsBirthYears"
                :max="maxDirectorsBirthYears"
                :step="1"
            ></filter-slider> -->
        </div>

        <div v-if="isTab(TabIndex.People) && $props.peopleRole === 'actor'" class="filter-tab-content">
            <filter-slider
                v-model="filterParams.actorVoteRange"
                label="Average rating"
                :step="0.1"
            ></filter-slider>

            <filter-slider
                v-model="filterParams.actorFilmCountRange"
                label="Rated films"
            ></filter-slider>

            <!-- Commented due to Issue #1
            <filter-slider
                v-model="filterParams.actorBirthYearRange"
                label="Birth year"
                :min="minActorsBirthYears"
                :max="maxActorsBirthYears"
                :step="1"
            ></filter-slider> -->
        </div>

        <div class="filter-buttons-block">
            <v-btn
                class="filter-button"
                elevation="0"
                @click="handleApplyFilters"
                >Apply</v-btn
            >
            <v-btn
                class="filter-button"
                elevation="0"
                @click="handleRollbackFilters"
                >Undo changes</v-btn
            >
            <v-btn
                class="filter-button"
                elevation="0"
                @click="handleResetFilters"
                >Reset</v-btn
            >
        </div>
    </div>
</template>

<script lang="ts">
import { mixins, Options } from "vue-class-component";
import StoreMixin from "../mixins/store.mixin";
import { TabIndex, type PersonRole, type iFilters } from "../common/types";
import {
    startupFilters,
    AUGUSTE_LUMIERE_BIRTH_YEAR,
    CURRENT_YEAR,
    THE_ARRIVAL_OF_THE_TRAIN_YEAR,
    DEFAULT_MAX_ACTOR_FILMS,
    DEFAULT_MAX_DIRECTOR_FILMS,
} from "../common/const";

type PropsType = {
    tabIndex: TabIndex;
    peopleRole: PersonRole;
};

@Options({
    props: {
        tabIndex: { type: Number, required: true },
        peopleRole: { type: String, required: true },
    },
})
export default class FilterTabComponent extends mixins(StoreMixin) {
    declare $props: PropsType;

    earliestFilmYear: number = THE_ARRIVAL_OF_THE_TRAIN_YEAR;
    currentYear: number = CURRENT_YEAR;

    minActorsBirthYears: number = AUGUSTE_LUMIERE_BIRTH_YEAR;
    maxActorsBirthYears: number = CURRENT_YEAR;

    minDirectorsBirthYears: number = AUGUSTE_LUMIERE_BIRTH_YEAR;
    maxDirectorsBirthYears: number = CURRENT_YEAR;

    maxActorsFilms: number = DEFAULT_MAX_ACTOR_FILMS;
    maxDirectorFilms: number = DEFAULT_MAX_DIRECTOR_FILMS;

    filterParams: iFilters = startupFilters();

    TabIndex = TabIndex;

    created() {
        this.fetchFilters(this.filterParams);

        const {
            earliestFilmYear,
            actorsBirthYears,
            directorsBirthYears,
            maxActorsFilms,
            maxDirectorFilms,
        } = this.getFilterRanges();

        this.earliestFilmYear = earliestFilmYear;
        [this.minActorsBirthYears, this.maxActorsBirthYears] = actorsBirthYears;
        [this.minDirectorsBirthYears, this.maxDirectorsBirthYears] =
            directorsBirthYears;
        this.maxActorsFilms = maxActorsFilms;
        this.maxDirectorFilms = maxDirectorFilms;

        const ratedFilmYears = this.votes
            .map((vote) => vote.year)
            .filter((year) => Number.isFinite(year));
        if (ratedFilmYears.length) {
            this.earliestFilmYear = Math.min(...ratedFilmYears);
        }
    }

    isTab(tab: TabIndex): boolean {
        return this.$props.tabIndex === tab;
    }

    handleValueClick(index: number) {
        this.filterParams.selectedVoteValues[index] =
            !this.filterParams.selectedVoteValues[index];
    }

    handleValueDoubleClick(index: number) {
        const isOnlySelected = this.filterParams.selectedVoteValues.every(
            (selected, valueIndex) => selected === (valueIndex === index)
        );
        this.filterParams.selectedVoteValues.forEach((_, valueIndex) => {
            this.filterParams.selectedVoteValues[valueIndex] =
                isOnlySelected || valueIndex === index;
        });
    }

    cssValueSelectedClass(index: number): string {
        if (this.filterParams.selectedVoteValues[index]) {
            return "active";
        }
        return "";
    }

    handleApplyFilters() {
        this.setFilters(this.filterParams);
    }

    handleRollbackFilters() {
        this.fetchFilters(this.filterParams);
    }

    handleResetFilters() {
        const defaultFilters = this.getDefaultFilters();
        defaultFilters.filmYearRange = [
            this.earliestFilmYear,
            this.currentYear,
        ];
        this.setFilters(defaultFilters);
        this.fetchFilters(this.filterParams);
    }
}
</script>

<style lang="sass">
.filter-tab
    display: flex
    flex-direction: column
    padding: 1.5rem
    gap: 1.5rem

    h2
        margin: 0
        padding-right: 3rem

    .filter-tab-content
        display: flex
        flex-direction: column
        gap: 1.5rem

    .filter-vote-value-picker
        display: flex
        flex-direction: column
        gap: 1rem

        .filter-vote-value-picker-grid
            display: grid
            grid-template-columns: repeat(5, 3rem)
            justify-content: center
            gap: 1rem

            .filter-vote-value-circle
                display: flex
                justify-content: center
                align-items: center
                width: 3rem
                height: 3rem

                border: 2px solid var(--neutral-shade-one)
                border-radius: 100%
                background-color: var(--background-color)

                cursor: pointer

                font-weight: bold
                user-select: none

                transition: 0.3s

                &.active
                    border-color: var(--value-color)
                    background-color: transparent

    .filter-buttons-block
        display: flex
        flex-direction: column
        gap: 0.75rem

        .filter-button
            min-height: 48px
            background-color: var(--neutral-shade-two) !important
            border-radius: 1em
            font-weight: bold

            &:hover
                filter: brightness(1.12)
</style>
