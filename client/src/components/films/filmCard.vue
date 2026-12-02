<template>
    <div class="film-card">
        <div v-if="!cardReady" class="card-spinner" role="status" aria-label="Loading film"><v-progress-circular indeterminate /></div>
        <div v-show="cardReady" class="card-content">
        <header class="film-card-header">
            <h3>{{ film.title }}</h3>
            <div class="film-card-meta">
                <button v-if="film.year" type="button" class="film-card-year" @click="onYearClick">{{ film.year }}</button>
                <div v-if="film.value && ratedDate" class="film-card-rated">
                    <span :class="['film-card-rating', `vote-value-${film.value}`]">{{ film.value }}</span><span> Rated {{ ratedDate }}</span>
                </div>
            </div>
        </header>
        <div class="film-card-main">
            <button v-if="posterSrc" ref="posterThumbnail" type="button" class="film-card-poster-button" :class="{ 'poster-thumbnail-hidden': thumbnailHidden }" :aria-label="`Enlarge poster for ${film.title}`" @click="openPoster">
                <img class="film-card-poster" :src="posterSrc" :alt="film.title" referrerpolicy="no-referrer" />
            </button>
            <div v-if="film.countries?.length || film.genres?.length" class="film-card-attributes">
                <div v-if="film.countries?.length" class="film-card-attribute-group">
                    <b>{{ film.countries.length === 1 ? "Country" : "Countries" }}</b>
                    <div class="film-card-attribute-list">
                        <button v-for="country in film.countries" :key="country" type="button" @click="onCountryClick(country)">{{ country }}</button>
                    </div>
                </div>
                <div v-if="film.genres?.length" class="film-card-attribute-group">
                    <b>{{ film.genres.length === 1 ? "Genre" : "Genres" }}</b>
                    <div class="film-card-attribute-list">
                        <button v-for="genre in film.genres" :key="genre" type="button" @click="onGenreClick(genre)">{{ titleCase(genre) }}</button>
                    </div>
                </div>
            </div>
            <div class="film-card-credits">
                <div v-for="group in creditGroups" :key="group.role" class="film-card-credit-group" :class="{ 'film-card-credit-group--multiple': group.people.length > 1 }">
                    <b>{{ group.label }}</b>
                    <div class="film-card-person-list">
                        <button
                            v-for="person in group.people"
                            :key="person.id"
                            type="button"
                            @click="onPersonClick(group.role, person.id)"
                        >{{ person.name }}</button>
                    </div>
                </div>
            </div>
        </div>
        <award-summary type="film" :id="selectedObjectId" @settled="onAwardsSettled" />
        <button
            type="button"
            class="external-film-link"
            @click="openExternalLink(film.letterboxdUri)"
        >
            <v-icon icon="$link" />
            <span>View on Letterboxd</span>
        </button>
        <Teleport to=".info-tab-viewport">
            <Transition name="film-poster" @enter="animatePosterEnter" @leave="animatePosterLeave">
                <div v-if="posterExpanded" class="film-poster-overlay" role="dialog" aria-modal="true" :aria-label="`Poster for ${film.title}`" @click.self="closePoster">
                    <div class="film-poster-frame">
                        <button
                            type="button"
                            class="film-poster-expanded"
                            :style="{ '--tilt-x': `${posterTiltX}deg`, '--tilt-y': `${posterTiltY}deg` }"
                            :aria-label="`Close poster for ${film.title}`"
                            @pointermove="tiltPoster"
                            @pointerleave="resetPosterTilt"
                            @click="closePoster"
                        >
                            <img :src="posterSrc" :alt="film.title" referrerpolicy="no-referrer" />
                        </button>
                    </div>
                </div>
            </Transition>
        </Teleport>
        </div>
    </div>
</template>

<script lang="ts">
import { mixins, Options } from "vue-class-component";
import StoreMixin from "../../mixins/store.mixin";
import QueryMixin from "../../mixins/query.mixin";
import { InfoTabStatus, type FilmPersonSummary, type PersonRole } from "../../common/types";

@Options({
    watch: {
        selectedObjectId() {
            this.closePoster();
            this.awardsReady = false;
            this.startLoadingDeadline();
            void this.loadFilm(this.selectedObjectId);
        },
    },
})
export default class FilmCardComponent extends mixins(StoreMixin, QueryMixin) {
    posterExpanded = false;
    thumbnailHidden = false;
    posterTiltX = 0;
    posterTiltY = 0;
    detailsReady = false;
    awardsReady = false;
    loadingDeadline: number | null = null;

    startLoadingDeadline() {
        if (this.loadingDeadline !== null) window.clearTimeout(this.loadingDeadline);
        const id = this.selectedObjectId;
        this.loadingDeadline = window.setTimeout(() => {
            if (id === this.selectedObjectId) {
                this.detailsReady = true;
                this.awardsReady = true;
            }
        }, 12000);
    }

    get cardReady() { return this.detailsReady && this.awardsReady; }

    onAwardsSettled(id: number) {
        if (id === this.selectedObjectId) this.awardsReady = true;
    }

    created() {
        this.startLoadingDeadline();
        void this.loadFilm(this.selectedObjectId);
    }

    mounted() {
        window.addEventListener("keydown", this.onPosterKeydown);
    }

    beforeUnmount() {
        if (this.loadingDeadline !== null) window.clearTimeout(this.loadingDeadline);
        window.removeEventListener("keydown", this.onPosterKeydown);
    }

    async loadFilm(id: number | null) {
        this.detailsReady = false;
        if (!id) return;
        const cached = this.getFilm(id);
        if (cached?.detailsLoaded) { this.detailsReady = true; return; }
        const film = await this.getFilmQuery(id);
        if (film) this.addFilm(film);
        if (id === this.selectedObjectId) this.detailsReady = true;
    }

    get film() {
        const filmId = this.selectedObjectId;
        return {
            ...this.votes.find((vote) => vote.filmId === filmId),
            ...this.films.find((film) => film.id === filmId),
        };
    }

    get posterSrc(): string {
        const url = this.film.posterBaseUrl;
        if (!url) return "";
        if (url.includes("image.tmdb.org/t/p/original")) {
            return url.replace("/original/", "/w342/");
        }
        return url;
    }

    openPoster() {
        this.thumbnailHidden = true;
        this.posterExpanded = true;
    }

    animatePosterEnter(element: Element, done: () => void) {
        this.animatePosterFromThumbnail(element, false, done);
    }

    animatePosterLeave(element: Element, done: () => void) {
        this.animatePosterFromThumbnail(element, true, done);
    }

    animatePosterFromThumbnail(element: Element, reverse: boolean, done: () => void) {
        const thumbnail = this.$refs.posterThumbnail as HTMLElement | undefined;
        const frame = element.querySelector<HTMLElement>(".film-poster-frame");
        if (!thumbnail || !frame || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            if (reverse) this.thumbnailHidden = false;
            done();
            return;
        }

        const from = thumbnail.getBoundingClientRect();
        const to = frame.getBoundingClientRect();
        const thumbnailTransform = `translate(${from.left + from.width / 2 - to.left - to.width / 2}px, ${from.top + from.height / 2 - to.top - to.height / 2}px) scale(${from.width / to.width}, ${from.height / to.height})`;
        const animation = frame.animate(
            reverse
                ? [{ transform: "none" }, { transform: thumbnailTransform }]
                : [{ transform: thumbnailTransform }, { transform: "none" }],
            { duration: 360, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
        );
        void animation.finished.then(() => {
            if (reverse) this.thumbnailHidden = false;
            done();
        }, () => {
            if (reverse) this.thumbnailHidden = false;
            done();
        });
    }

    tiltPoster(event: PointerEvent) {
        if (event.pointerType !== "mouse" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
        this.posterTiltX = -((event.clientY - bounds.top) / bounds.height - 0.5) * 9;
        this.posterTiltY = ((event.clientX - bounds.left) / bounds.width - 0.5) * 9;
    }

    resetPosterTilt() {
        this.posterTiltX = 0;
        this.posterTiltY = 0;
    }

    closePoster() {
        this.posterExpanded = false;
        this.resetPosterTilt();
    }

    onPosterKeydown(event: KeyboardEvent) {
        if (event.key === "Escape" && this.posterExpanded) this.closePoster();
    }

    get creditGroups(): Array<{ role: PersonRole; label: string; people: FilmPersonSummary[] }> {
        const groups: Array<{ role: PersonRole; label: string; people: FilmPersonSummary[] }> = [
            { role: "director", label: this.film.directors?.length === 1 ? "Director" : "Directors", people: this.film.directors ?? [] },
            { role: "actor", label: "Cast", people: this.film.actors?.slice(0, 5) ?? [] },
            { role: "writer", label: this.film.writers?.length === 1 ? "Writer" : "Writers", people: this.film.writers ?? [] },
            { role: "cinematographer", label: "Cinematography", people: this.film.cinematographers ?? [] },
            { role: "composer", label: this.film.composers?.length === 1 ? "Composer" : "Composers", people: this.film.composers ?? [] },
        ];
        return groups.filter((group) => group.people.length > 0);
    }

    get ratedDate(): string {
        const rawDate = this.film.time?.split(" ")[0];
        if (!rawDate) return "";
        const [day, month, shortYear] = rawDate.split(".");
        if (!day || !month || !shortYear) return rawDate;
        return `${day}.${month}.20${shortYear}`;
    }

    onPersonClick(role: PersonRole, personId: number) {
        this.setInfoTab(role as unknown as InfoTabStatus, personId);
    }

    openExternalLink(url?: string) {
        if (url) window.open(url, "_blank", "noopener,noreferrer");
    }

    onYearClick() {
        const year = Number(this.film.year);
        if (!Number.isFinite(year)) return;
        this.openFilmList(String(year), this.votes.filter((vote) => vote.year === year).map((vote) => vote.filmId));
    }

    async onCountryClick(name: string) {
        if (!this.countries.length) this.setCountries(await this.getCountriesQuery(this.userId));
        const country = this.countries.find((item) => item.name === name);
        if (country) this.openFilmList(country.name, country.films);
    }

    async onGenreClick(name: string) {
        if (!this.genres.length) this.setGenres(await this.getGenresQuery(this.userId));
        const genre = this.genres.find((item) => item.name === name);
        if (genre) this.openFilmList(this.titleCase(genre.name), genre.films);
    }

    titleCase(value: string) {
        return value.replace(/\b\w/g, (letter) => letter.toUpperCase());
    }
}
</script>

<style lang="sass">
.film-card
    display: flex
    flex-direction: column
    gap: 1.25rem
    padding: 1.5rem
    min-height: 100%
    box-sizing: border-box
    .card-content
        display: contents
    .card-spinner
        flex: 1
        display: flex
        align-items: center
        justify-content: center

    .film-card-header
        padding-right: 2rem

        h3
            margin: 0 0 0.35rem
            font-size: 1.35rem

    .film-card-meta
        display: flex
        flex-direction: column
        align-items: flex-start
        gap: 0.25rem

    .film-card-year
        appearance: none
        padding: 0
        border: 0
        background: transparent
        color: var(--secondary-text-color)
        font: inherit
        font-size: 1.1rem
        font-weight: normal
        cursor: pointer

        &:hover, &:focus-visible
            color: var(--kinopoisk-color)

    .film-card-rated
        color: var(--secondary-text-color)
        font-size: 1.1rem

    .film-card-rating
        color: var(--value-color)
        font-weight: bold

    .film-card-main
        display: grid
        grid-template-columns: 128px minmax(0, 1fr)
        align-items: start
        column-gap: 1.25rem
        row-gap: 1.25rem
        min-width: 0

    .film-card-poster-button
        display: block
        width: 100%
        padding: 0
        border: 0
        border-radius: 5px
        background: transparent
        cursor: zoom-in

        &:focus-visible
            outline: 2px solid var(--kinopoisk-color)
            outline-offset: 3px

        &.poster-thumbnail-hidden
            opacity: 0

    .film-card-poster
        display: block
        width: 100%
        aspect-ratio: 2 / 3
        object-fit: cover
        object-position: top
        background: var(--neutral-shade-one)
        border-radius: 5px

    .film-card-credits
        display: flex
        flex-direction: column
        grid-column: 1 / -1
        width: 100%
        min-width: 0
        text-align: left
        border-top: 1px solid rgb(255 255 255 / 8%)

    .film-card-attributes
        display: flex
        flex-direction: column
        width: 100%
        min-width: 0

    .film-card-attribute-group
        display: flex
        flex-direction: column
        gap: 0.3rem
        padding: 0 0 0.9rem

        &:last-child
            padding-bottom: 0

    .film-card-credit-group
        display: grid
        grid-template-columns: minmax(0, 42%) minmax(0, 1fr)
        align-items: center
        gap: 0.75rem
        padding: 0.75rem 0
        border-bottom: 1px solid rgb(255 255 255 / 8%)
        min-width: 0

        &.film-card-credit-group--multiple
            align-items: start

    .film-card-attribute-group b, .film-card-credit-group b
        color: var(--secondary-text-color)
        font-size: 0.72rem
        text-transform: uppercase
        letter-spacing: 0.06em
        line-height: 1.6

    .film-card-attribute-list, .film-card-person-list
        button
            appearance: none
            padding: 0
            border: 0
            background: transparent
            color: var(--main-text-color)
            font: inherit
            line-height: inherit
            text-align: left
            cursor: pointer

            &:hover, &:focus-visible
                color: var(--kinopoisk-color)

    .film-card-attribute-list
        display: flex
        flex-wrap: wrap
        gap: 0.35rem
        min-width: 0

        button
            padding: 0.2rem 0.5rem
            border: 1px solid var(--neutral-shade-two)
            border-radius: 0.4rem
            background: var(--neutral-shade-one)
            color: var(--main-text-color)
            line-height: 1.4
            transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease

            &:hover, &:focus-visible
                background: var(--kinopoisk-color)
                border-color: var(--kinopoisk-color)
                color: var(--neutral-shade-one)

    .film-card-person-list
        display: flex
        flex-direction: column
        align-items: flex-start
        gap: 0.1rem
        min-width: 0
        line-height: 1.6

.film-poster-overlay
    position: absolute
    inset: 0
    z-index: 3
    display: flex
    align-items: center
    justify-content: center
    padding: 3.5rem 1.5rem
    box-sizing: border-box

    &::before
        content: ""
        position: absolute
        inset: 0
        background: rgb(16 16 16 / 88%)
        backdrop-filter: blur(8px)
        pointer-events: none

    .film-poster-frame
        position: relative

.film-poster-frame
    width: min(100%, 340px, calc(66.67vh - 8.67rem))
    aspect-ratio: 2 / 3
    border-radius: 8px
    transform-origin: center

.film-poster-expanded
    display: block
    width: 100%
    padding: 0
    border: 0
    border-radius: 8px
    background: transparent
    cursor: zoom-out
    transform: perspective(900px) rotateX(var(--tilt-x)) rotateY(var(--tilt-y))
    transition: transform 120ms ease-out
    will-change: transform

    img
        display: block
        width: 100%
        height: 100%
        aspect-ratio: 2 / 3
        object-fit: cover
        object-position: top
        border-radius: inherit

.film-poster-enter-active, .film-poster-leave-active
    &::before
        transition: opacity 300ms ease

.film-poster-enter-from, .film-poster-leave-to
    &::before
        opacity: 0

@media (prefers-reduced-motion: reduce)
    .film-poster-enter-active, .film-poster-leave-active
        transition: none

    .film-poster-expanded
        transition: none

.external-film-link
    display: flex
    align-items: center
    justify-content: center
    gap: 0.4rem
    padding: 0.75rem 1rem
    border-radius: 1em
    background: var(--neutral-shade-two)
    color: var(--main-text-color)
    font-size: 0.9rem
    font-weight: bold
    margin-top: auto
    text-decoration: none
    transition: background-color 150ms ease
    border: 0
    font: inherit
    font-weight: bold
    cursor: pointer

    &:hover
        background: #666
        color: var(--main-text-color)

    &:focus-visible
        outline: 2px solid var(--neutral-shade-two)
        outline-offset: 2px

</style>
