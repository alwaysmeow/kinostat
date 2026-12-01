<template>
    <div class="persons-list">
        <toolbar v-model="toolbarSettings" :sort-types="sortTypes"></toolbar>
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
import StoreMixin from "../mixins/store.mixin";

import { SortOrder } from "../common/types";
import type { Person, PersonRole, SortType, iToolbar } from "../common/types";

type PropsType = {
    list: PersonRole;
};

@Options({
    props: {
        list: { type: String, required: true },
    },
})
export default class DirectorsListComponent extends mixins(StoreMixin) {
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
        let filterFunction: (person: Person) => boolean;

        if (this.$props.list === "director") {
            filterFunction = (person: Person): boolean => {
                return (
                    person.films.length >= this.filters.directorFilmCountRange[0] &&
                    person.films.length <= this.filters.directorFilmCountRange[1] &&
                    person.averageVote >= this.filters.directorVoteRange[0] &&
                    person.averageVote <= this.filters.directorVoteRange[1]
                    // and birth year
                );
            };
        } else if (this.$props.list === "actor") {
            filterFunction = (person: Person): boolean => {
                return (
                    person.films.length >= this.filters.actorFilmCountRange[0] &&
                    person.films.length <= this.filters.actorFilmCountRange[1] &&
                    person.averageVote >= this.filters.actorVoteRange[0] &&
                    person.averageVote <= this.filters.actorVoteRange[1]
                    // and birth year
                );
            };
        } else return [...this.persons];

        return [...this.persons].filter(filterFunction);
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
        if (searchLine) {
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
}
</script>

<style lang="sass">
.persons-list
    display: flex
    flex-direction: column
    gap: 1rem

.person-items
    display: grid
    grid-template-columns: repeat(4, 1fr)
    gap: 1rem
</style>
