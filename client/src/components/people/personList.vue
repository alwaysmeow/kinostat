<template>
    <div class="persons-list">
        <toolbar v-model="toolbarSettings" :sort-types="sortTypes"></toolbar>
        <div class="persons-count" aria-live="polite">{{ personCount }} {{ personCount === 1 ? "person" : "people" }}</div>
        <div class="person-items">
            <person-item
                v-for="person in searchFilteredPersons"
                :id="person.id"
                :list="$props.list"
                :key="person.id"
            ></person-item>
        </div>
    </div>
</template>

<script lang="ts">
import { Options, mixins } from "vue-class-component";
import StoreMixin from "../../mixins/store.mixin";

import { SortOrder } from "../../common/types";
import type { Person, PersonRole, SortType, iToolbar } from "../../common/types";

type PropsType = {
    list: PersonRole;
    showUnknownGender: boolean;
};

@Options({
    props: {
        list: { type: String, required: true },
        showUnknownGender: Boolean,
    },
})
class DirectorsListComponent extends mixins(StoreMixin) {
    declare $props: PropsType;

    toolbarSettings: iToolbar = {
        searchLine: "",
    };

    sortTypes: SortType[] = [
        {
            order: SortOrder.Descending,
            attribute: "name",
            title: "Alphabetical",
            type: "string",
        },
        {
            order: SortOrder.Descending,
            attribute: "averageVote",
            title: "Highest rated",
            type: "number",
        },
        {
            order: SortOrder.Ascending,
            attribute: "averageVote",
            title: "Lowest rated",
            type: "number",
        },
        {
            order: SortOrder.Descending,
            attribute: "films",
            title: "Most rated films",
            type: "length",
        },
    ];

    get persons(): Person[] {
        return this.getPeopleByRole(this.$props.list);
    }

    get filteredPersons(): Person[] {
        if (this.$props.showUnknownGender) {
            return this.persons.filter((person) => (person.gender ?? 0) === 0);
        }
        const filmCountRange = this.filters.personFilmCountRanges[this.$props.list];
        const voteRange = this.filters.personVoteRanges[this.$props.list];
        const additionalRoles = this.filters.personAdditionalRoles[this.$props.list];
        const gender = this.filters.personGender[this.$props.list];
        const roleIds = additionalRoles.map((role) =>
            new Set(this.getPeopleByRole(role).map((person) => person.id))
        );
        return this.persons.filter((person) =>
            roleIds.every((ids) => ids.has(person.id)) &&
            (gender === null || person.gender === gender) &&
            person.films.length >= filmCountRange[0] &&
            person.films.length <= filmCountRange[1] &&
            person.averageVote >= voteRange[0] &&
            person.averageVote <= voteRange[1]
        );
    }

    get sortedPersons(): Person[] {
        const compare = this.toolbarSettings.compareFunction;
        if (compare) {
            return [...this.filteredPersons].sort(compare);
        }
        return this.filteredPersons;
    }

    get searchFilteredPersons(): Person[] {
        const searchLine = this.toolbarSettings.searchLine;
        if (searchLine && !this.$props.showUnknownGender) {
            const filterFunction = (person: Person): boolean => {
                const fullname: string = person.name.toLocaleLowerCase();
                const names: string[] = fullname.split(/[ ,.:]+/);
                return (
                    names.some((word) => word.startsWith(searchLine)) ||
                    fullname.startsWith(searchLine)
                );
            };

            return [...this.sortedPersons].filter(filterFunction);
        }

        return this.sortedPersons;
    }

    get personCount(): number {
        return this.searchFilteredPersons.length;
    }
}

export default DirectorsListComponent;
</script>

<style lang="sass">
.persons-list
    display: flex
    flex-direction: column
    gap: 1rem

.persons-count
    color: var(--secondary-text-color)
    font-size: 0.9rem

.person-items
    display: grid
    grid-template-columns: repeat(4, 1fr)
    gap: 1rem
</style>
