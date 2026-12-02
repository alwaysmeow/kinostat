<template>
    <div
        :class="['contribution-item', cssValueClass]"
        role="button"
        tabindex="0"
        @click="onClick"
        @keydown.enter.prevent="onClick"
        @keydown.space.prevent="onClick"
    >
        <span class="contribution-title">
            {{ film.title }}
        </span>
        <span class="contribution-vote-value">
            {{ film.value }}
        </span>
    </div>
</template>

<script lang="ts">
import { mixins, Options } from "vue-class-component";
import StoreMixin from "../../mixins/store.mixin";
import { InfoTabStatus } from "../../common/types";

type PropsType = {
    id: number,
}

@Options({
    props: {
        id: Number,
    }
})

export default class FilmContributionItemComponent extends mixins(StoreMixin) {
    declare $props: PropsType;

    get film() {
        const vote = this.votes.find(vote => vote.filmId === this.$props.id);
        const film = this.films.find(film => film.id === this.$props.id);
        return {
            ...vote,
            ...film,
        }
    }

    get cssValueClass(): string {
        return `vote-value-${this.film.value}`;
    }

    onClick() {
        this.setInfoTab(InfoTabStatus.Film, this.$props.id);
    }
}
</script>

<style lang="sass">
.contribution-item
    display: flex
    justify-content: space-between
    align-items: center
    width: 100%
    box-sizing: border-box
    padding: 0.7rem 0.85rem
    border: 0
    border-radius: 0.75rem
    background: var(--neutral-shade-two)
    color: var(--main-text-color)
    font: inherit
    text-align: left
    cursor: pointer
    transition: background-color 140ms ease

    &:hover, &:focus-visible
        background: var(--value-color)
        color: #fff

        .contribution-vote-value
            color: #fff

    &:focus-visible
        outline: 2px solid var(--value-color)
        outline-offset: 2px

.contribution-title
    min-width: 0

.contribution-vote-value
    font-weight: bold
    color: var(--value-color)
</style>
