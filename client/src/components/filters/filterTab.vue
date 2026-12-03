<template>
    <div class="filter-tab">
        <h2 class="filter-panel-title">Filters</h2>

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

        <div v-if="isTab(TabIndex.People)" class="filter-tab-content">
            <filter-slider
                v-model="filterParams.personVoteRanges[$props.peopleRole]"
                label="Average rating"
                :step="0.1"
            ></filter-slider>

            <filter-slider
                v-model="filterParams.personFilmCountRanges[$props.peopleRole]"
                label="Rated films"
                :max="maxPersonFilms"
            ></filter-slider>

            <div class="filter-additional-roles">
                <h3>Also known as</h3>
                <label v-for="role in availableRoles" :key="role.value">
                    <span>{{ role.label }}</span>
                    <input
                        v-model="filterParams.personAdditionalRoles[$props.peopleRole]"
                        type="checkbox"
                        :value="role.value"
                    />
                    <span class="role-switch" aria-hidden="true"></span>
                </label>
            </div>

            <div class="filter-gender">
                <h3>Gender</h3>
                <option-picker
                    v-model="filterParams.personGender[$props.peopleRole]"
                    :options="genderOptions"
                    aria-label="Gender"
                    fill
                />
                <button
                    class="filter-gender-hint"
                    type="button"
                    :aria-pressed="$props.showUnknownGender"
                    @click="$emit('update:show-unknown-gender', !$props.showUnknownGender)"
                >
                    <v-icon :icon="informationIcon" size="16" aria-hidden="true" />
                    <span>Gender unspecified for {{ unknownGenderCount }} {{ unknownGenderCount === 1 ? 'person' : 'people' }}</span>
                </button>
            </div>
        </div>

        <div class="filter-buttons-block">
            <v-btn
                class="filter-button filter-button-primary"
                elevation="0"
                @click="handleApplyFilters"
                >Apply</v-btn
            >
            <div class="filter-secondary-buttons">
                <v-btn class="filter-button" elevation="0" @click="handleRollbackFilters">Undo changes</v-btn>
                <v-btn class="filter-button" elevation="0" @click="handleResetFilters">Reset</v-btn>
            </div>
        </div>
    </div>
</template>

<script lang="ts">
import { mixins, Options } from "vue-class-component";
import { mdiInformationOutline } from "@mdi/js";
import StoreMixin from "../../mixins/store.mixin";
import { TabIndex, PERSON_ROLES, type PersonRole, type iFilters } from "../../common/types";
import {
    startupFilters,
    CURRENT_YEAR,
    THE_ARRIVAL_OF_THE_TRAIN_YEAR,
} from "../../common/const";

type PropsType = {
    tabIndex: TabIndex;
    peopleRole: PersonRole;
    showUnknownGender: boolean;
};

@Options({
    props: {
        tabIndex: { type: Number, required: true },
        peopleRole: { type: String, required: true },
        showUnknownGender: Boolean,
    },
})
class FilterTabComponent extends mixins(StoreMixin) {
    declare $props: PropsType;

    earliestFilmYear: number = THE_ARRIVAL_OF_THE_TRAIN_YEAR;
    currentYear: number = CURRENT_YEAR;

    filterParams: iFilters = startupFilters();

    TabIndex = TabIndex;
    informationIcon = mdiInformationOutline;
    genderOptions = [
        { label: "All", value: null },
        { label: "Women", value: 1 },
        { label: "Men", value: 2 },
        { label: "Non-binary", value: 3 },
    ];

    get unknownGenderCount() {
        return this.getPeopleByRole(this.$props.peopleRole)
            .filter((person) => (person.gender ?? 0) === 0).length;
    }

    get availableRoles() {
        const labels: Record<PersonRole, string> = {
            actor: "Actor", director: "Director", writer: "Writer",
            cinematographer: "Cinematographer", composer: "Composer",
        };
        return PERSON_ROLES.filter((role) => role !== this.$props.peopleRole)
            .map((value) => ({ value, label: labels[value] }));
    }

    get maxPersonFilms(): number {
        return this.getMaxPersonFilms(this.$props.peopleRole);
    }

    created() {
        this.fetchFilters(this.filterParams);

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
        this.$emit("update:show-unknown-gender", false);
        this.setFilters(this.filterParams);
        this.$emit("roles-selected", this.filterParams.personAdditionalRoles[this.$props.peopleRole]);
    }

    handleRollbackFilters() {
        this.fetchFilters(this.filterParams);
    }

    handleResetFilters() {
        this.$emit("update:show-unknown-gender", false);
        const defaultFilters = this.getDefaultFilters();
        defaultFilters.filmYearRange = [
            this.earliestFilmYear,
            this.currentYear,
        ];
        this.setFilters(defaultFilters);
        this.fetchFilters(this.filterParams);
    }
}

export default FilterTabComponent;
</script>

<style lang="sass">
.filter-tab
    display: flex
    flex-direction: column
    padding: 1.5rem
    gap: 1.75rem

    .filter-panel-title
        margin: 0
        padding-right: 3rem
        font-size: 1.4rem
        line-height: 1.3
        letter-spacing: -0.02em

    .filter-tab-content
        display: flex
        flex-direction: column
        gap: 1.75rem

        h3
            margin: 0
            color: var(--secondary-text-color)
            font-size: 0.8rem
            font-weight: 700
            line-height: 1.4
            letter-spacing: 0.02em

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

    .filter-additional-roles
        display: flex
        flex-direction: column
        gap: 0.35rem

        h3
            margin-bottom: 0.3rem

        label
            display: flex
            align-items: center
            justify-content: space-between
            min-height: 2.5rem
            padding: 0
            cursor: pointer

            &:hover
                color: var(--accent-color)

            input
                position: absolute
                width: 1px
                height: 1px
                opacity: 0

                &:checked + .role-switch
                    background: var(--accent-color)

                    &::after
                        transform: translateX(1.15rem)

                &:focus-visible + .role-switch
                    outline: 2px solid var(--accent-color)
                    outline-offset: 3px

            .role-switch
                position: relative
                flex: 0 0 auto
                width: 2.6rem
                height: 1.45rem
                border-radius: 1rem
                background: var(--neutral-shade-two)
                transition: background 0.2s ease

                &::after
                    content: ""
                    position: absolute
                    top: 0.2rem
                    left: 0.2rem
                    width: 1.05rem
                    height: 1.05rem
                    border-radius: 50%
                    background: white
                    box-shadow: 0 1px 3px #0003
                    transition: transform 0.2s ease

    .filter-gender
        display: flex
        flex-direction: column
        gap: 0.6rem

    .filter-gender-hint
        align-self: center
        display: inline-flex
        align-items: center
        gap: 0.4rem
        padding: 0
        border: 0
        background: transparent
        color: var(--secondary-text-color)
        font-size: 0.8rem

        &:hover, &[aria-pressed="true"]
            color: var(--accent-color)

    .filter-buttons-block
        display: flex
        flex-direction: column
        gap: 0.6rem
        padding-top: 0.3rem

        .filter-secondary-buttons
            display: grid
            grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)
            gap: 0.6rem

        .filter-button
            min-width: 0
            min-height: 44px
            background-color: var(--neutral-shade-two) !important
            border-radius: 0.7rem
            font-weight: 600
            letter-spacing: 0
            text-transform: none

            &.filter-button-primary
                background-color: var(--accent-color) !important
                color: white !important

            &:hover
                filter: brightness(1.12)
</style>
