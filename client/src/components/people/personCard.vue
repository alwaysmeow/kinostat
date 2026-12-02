<template>
    <div class="person-card">
        <div v-if="!cardReady" class="card-spinner" role="status" aria-label="Loading person"><v-progress-circular indeterminate /></div>
        <div v-show="cardReady" class="card-content">
        <header class="person-card-header">
            <h3>{{ person?.name ?? fallbackPerson?.name ?? "Loading..." }}</h3>
            <div v-if="averageVote" class="person-card-average">
                <span :class="['person-card-average-value', averageVoteColorClass]">{{ averageVote }}</span>
                <span> Average rating</span>
            </div>
        </header>
        <div class="person-role-switch" role="group" aria-label="Person roles">
            <button
                v-for="role in visibleRoles"
                :key="role"
                type="button"
                :class="['person-role-button', { active: role === currentRole }]"
                :aria-pressed="role === currentRole"
                @click="switchRole(role)"
            >{{ roleLabels[role] }}</button>
        </div>
        <img v-if="person?.photo || fallbackPerson?.photo" class="person-card-photo" :src="person?.photo ?? fallbackPerson?.photo" :alt="person?.name ?? fallbackPerson?.name" />
        <div v-else class="person-card-photo person-card-photo-placeholder" aria-hidden="true">
            <v-icon icon="$account" />
        </div>
        <award-summary type="person" :id="selectedObjectId" :user-id="userId" @settled="onAwardsSettled" />
        <div v-if="person" class="person-contribution-heading">
            <span>Rated films</span>
            <span>{{ person.films.length }}</span>
        </div>
        <div v-if="person" class="person-contribution">
            <film-contribution-item v-for="id in person.films" :id="id" :key="id" />
        </div>
        <div v-else class="person-card-loading">Loading filmography...</div>
        <button
            type="button"
            class="external-person-link"
            @click="openTmdbProfile"
        >
            <v-icon icon="$link" />
            <span>View on TMDB</span>
        </button>
        </div>
    </div>
</template>

<script lang="ts">
import { mixins, Options } from "vue-class-component";
import StoreMixin from "../../mixins/store.mixin";
import QueryMixin from "../../mixins/query.mixin";
import { InfoTabStatus, PERSON_ROLES, type PersonRole } from "../../common/types";

@Options({
    watch: {
        selectedObjectId: "loadCard",
        infoTabStatus: "loadRole",
    },
})
export default class PersonCardComponent extends mixins(StoreMixin, QueryMixin) {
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
    availableRoles: PersonRole[] = [];
    roleLabels: Record<PersonRole, string> = {
        actor: "Actor",
        director: "Director",
        writer: "Writer",
        cinematographer: "Cinematographer",
        composer: "Composer",
    };

    created() {
        this.loadCard(this.selectedObjectId);
    }

    beforeUnmount() {
        if (this.loadingDeadline !== null) window.clearTimeout(this.loadingDeadline);
    }

    get currentRole(): PersonRole {
        return this.infoTabStatus as PersonRole;
    }

    get visibleRoles(): PersonRole[] {
        return this.availableRoles.length ? this.availableRoles : [this.currentRole];
    }

    loadCard(id: number | null) {
        this.awardsReady = false;
        this.startLoadingDeadline();
        void this.loadPerson(id);
        void this.loadRoles(id);
    }

    loadRole() {
        if (PERSON_ROLES.includes(this.infoTabStatus as PersonRole)) {
            this.startLoadingDeadline();
            void this.loadPerson(this.selectedObjectId);
        }
    }

    async loadRoles(id: number | null) {
        this.availableRoles = [];
        if (!id || !this.userId) return;
        try {
            this.availableRoles = await this.getPersonRolesQuery(id, this.userId);
        } catch (error) {
            console.error(error);
        }
    }

    switchRole(role: PersonRole) {
        if (role === this.currentRole || !this.selectedObjectId) return;
        this.setInfoTab(role as unknown as InfoTabStatus, this.selectedObjectId);
    }

    openTmdbProfile() {
        if (this.selectedObjectId) {
            window.open(`https://www.themoviedb.org/person/${this.selectedObjectId}`, "_blank", "noopener,noreferrer");
        }
    }

    async loadPerson(id: number | null) {
        this.detailsReady = false;
        if (!id || !this.userId) { this.detailsReady = true; return; }
        const role = this.infoTabStatus as PersonRole;
        const cached = this.getPersonByRole(role, id);
        if (cached?.films?.length) { this.detailsReady = true; return; }
        try {
            const person = await this.getPersonQuery(id, this.userId, role);
            if (person && id === this.selectedObjectId && role === this.infoTabStatus) {
                const { filmography, img, ...rest } = person;
                this.addPerson(role, { ...rest, photo: img?.photo?.x2 || img?.photo?.x1 });
            }
        } catch (error) {
            console.error(error);
        } finally {
            if (id === this.selectedObjectId && role === this.infoTabStatus) this.detailsReady = true;
        }
    }

    get person() {
        const personId = this.selectedObjectId;
        if (!personId) return null;
        return this.getPersonByRole(this.infoTabStatus as PersonRole, personId) ?? null;
    }

    get fallbackPerson() {
        const personId = this.selectedObjectId;
        if (!personId) return null;
        for (const role of this.availableRoles) {
            const person = this.getPersonByRole(role, personId);
            if (person) return person;
        }
        return null;
    }

    get averageVote(): string {
        if (!this.averageVoteNumber) return "";
        return this.averageVoteNumber.toFixed(1).replace(/\.0$/, "");
    }

    get averageVoteNumber(): number {
        const supplied = Number(this.person?.averageVote);
        if (supplied > 0) return supplied;
        const filmIds = new Set(this.person?.films ?? []);
        const values = this.votes
            .filter((vote) => filmIds.has(vote.filmId))
            .map((vote) => Number(vote.value))
            .filter((value) => Number.isFinite(value));
        if (!values.length) return 0;
        return values.reduce((sum, value) => sum + value, 0) / values.length;
    }

    get averageVoteColorClass(): string {
        const value = Math.max(1, Math.min(10, Math.round(this.averageVoteNumber)));
        return `vote-value-${value}`;
    }
}
</script>

<style lang="sass">
.person-card
    display: flex
    flex-direction: column
    gap: 1.25rem
    padding: 1.5rem
    height: 100%
    box-sizing: border-box
    .card-content
        display: contents
    .card-spinner
        flex: 1
        display: flex
        align-items: center
        justify-content: center

.person-card-header
    padding-right: 3rem

    h3
        margin: 0 0 0.35rem
        font-size: 1.35rem

.person-role-switch
    display: flex
    flex-wrap: wrap
    gap: 0.4rem

.person-role-button
    padding: 0.4rem 0.7rem
    border: 1px solid var(--neutral-shade-two)
    border-radius: 0.65rem
    background: transparent
    color: var(--secondary-text-color)
    font: inherit
    font-size: 0.78rem
    font-weight: 600
    cursor: pointer

    &:hover, &:focus-visible
        color: var(--main-text-color)

    &:focus-visible
        outline: 2px solid var(--kinopoisk-color)
        outline-offset: 2px

    &.active
        background: var(--neutral-shade-two)
        color: var(--main-text-color)

.person-card-loading
    color: var(--secondary-text-color)
    font-size: 0.9rem

.person-card-average
    color: var(--secondary-text-color)

.person-card-average-value
    color: var(--value-color)
    font-weight: bold

.person-card-photo
    display: block
    width: min(100%, 240px)
    height: auto
    max-height: none
    align-self: center
    object-fit: contain
    border-radius: 5px

.person-card-photo-placeholder
    display: flex
    align-items: center
    justify-content: center
    aspect-ratio: 2 / 3
    background: var(--neutral-shade-two)
    color: var(--secondary-text-color)

    .v-icon
        font-size: clamp(4rem, 7vw, 7rem)

.external-person-link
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

.person-contribution-heading
    display: flex
    justify-content: space-between
    color: var(--secondary-text-color)
    font-size: 0.8rem
    font-weight: bold
    text-transform: uppercase
    letter-spacing: 0.06em

.person-contribution
    display: flex
    flex-direction: column
    gap: 0.5rem
</style>
