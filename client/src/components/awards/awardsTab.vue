<template>
    <section class="awards-tab">
        <header class="awards-header">
            <div>
                <h1>Awards</h1>
                <p>Film awards by ceremony year, with your watched films highlighted.</p>
            </div>
            <div class="awards-controls">
                <select v-model="organization" aria-label="Award organization"><option value="oscars">Oscars</option><option value="cannes">Cannes</option></select>
                <select v-model.number="year" aria-label="Ceremony year"><option v-for="item in years" :key="item" :value="item">{{ item }}</option></select>
            </div>
        </header>
        <p v-if="loading" class="awards-message">Loading ceremony…</p>
        <p v-else-if="error" class="awards-message">{{ error }}</p>
        <p v-else-if="!event" class="awards-message">No ceremony found for this year.</p>
        <template v-else>
            <div class="awards-event-title"><h2>{{ event.name }}</h2><span v-if="event.eligibilityLabel">For {{ event.eligibilityLabel }}</span></div>
            <p v-if="event.notes" class="awards-message">{{ event.notes }}</p>
            <div v-if="categories.length" class="awards-view"><button :class="{ active: watchedOnly }" @click="watchedOnly = !watchedOnly">Watched only <strong>{{ watchedCount }}</strong></button></div>
            <p v-if="!categories.length" class="awards-message">
                AwardDB's API returned no film award results for this edition.
                <a v-if="event.sourceUrl" :href="event.sourceUrl" target="_blank" rel="noopener noreferrer">Open the official festival results</a>
            </p>
            <p v-else-if="!visibleCategories.length" class="awards-message">No watched films in this ceremony.</p>
            <div v-for="category in visibleCategories" :key="category.name" class="awards-category">
                <h3>{{ category.name }}</h3>
                <div v-for="unit in category.units" :key="unit.id" class="awards-result">
                    <span :class="['awards-status', unit.status]">{{ unit.status === 'nomination' ? 'Nominee' : 'Winner' }}</span>
                    <div class="awards-works">
                        <div v-if="unit.recipients.length" class="awards-recipients">
                            <template v-for="(person, index) in unit.recipients" :key="index">
                                <span v-if="index">, </span>
                                <button v-if="person.personId" @click="openPerson(person.personId, person.role)">{{ person.name }}</button>
                                <span v-else>{{ person.name }}</span>
                            </template>
                        </div>
                        <template v-for="(work, index) in unit.works" :key="index">
                            <button v-if="work.filmId" class="watched" @click="openFilm(work.filmId)">{{ work.title }} <small>★ {{ work.rating }}</small></button>
                            <span v-else>{{ work.title }}</span>
                        </template>
                    </div>
                </div>
            </div>
        </template>
    </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { InfoTabStatus, type PersonRole } from "../../common/types";
import useInterface from "../../store/interface";

type Work = { title: string; filmId: number | null; rating: number | null };
type Category = { name: string; units: Array<{ id: string; status: string; recipients: Array<{ name: string; personId: number | null; role: PersonRole }>; works: Work[] }> };
const props = defineProps<{ userId: string | number }>();
const organization = ref<"oscars" | "cannes">("oscars");
const year = ref(new Date().getFullYear());
const years = computed(() => Array.from({ length: new Date().getFullYear() - (organization.value === "oscars" ? 1929 : 1946) + 1 }, (_, index) => new Date().getFullYear() - index));
const event = ref<{ name: string; eligibilityLabel: string | null; notes: string | null; sourceUrl: string | null } | null>(null);
const categories = ref<Category[]>([]);
const loading = ref(false);
const error = ref("");
const watchedOnly = ref(true);
const watchedCount = computed(() => new Set(categories.value.flatMap((category) => category.units.flatMap((unit) => unit.works.map((work) => work.filmId))).filter(Boolean)).size);
const visibleCategories = computed(() => categories.value.map((category) => ({ ...category, units: category.units.map((unit) => ({ ...unit, works: watchedOnly.value ? unit.works.filter((work) => work.filmId) : unit.works })).filter((unit) => unit.works.length) })).filter((category) => category.units.length));
function openFilm(id: number) { useInterface().setInfoTab(InfoTabStatus.Film, id); }
function openPerson(id: number, role: PersonRole) { useInterface().setInfoTab(role as InfoTabStatus, id); }
watch([organization, year, () => props.userId], async (_value, _old, onCleanup) => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    loading.value = true; error.value = ""; event.value = null; categories.value = [];
    try {
        const query = new URLSearchParams({ organization: organization.value, year: String(year.value), user_id: String(props.userId) });
        const response = await fetch(`/api/award-events?${query}`, { signal: controller.signal });
        if (!response.ok) throw new Error(response.status === 503 ? "AwardDB is not configured." : "Could not load ceremony results.");
        const result = await response.json() as { event: typeof event.value; categories: Category[] };
        if (!controller.signal.aborted) { event.value = result.event; categories.value = result.categories; }
    } catch (cause) {
        if (!controller.signal.aborted) error.value = cause instanceof Error ? cause.message : "Could not load ceremony results.";
    } finally { if (!controller.signal.aborted) loading.value = false; }
}, { immediate: true });
</script>

<style lang="sass" scoped>
.awards-tab
    max-width: 900px
    margin: 0 auto
    padding: 1.5rem
.awards-header, .awards-event-title
    display: flex
    justify-content: space-between
    align-items: center
    gap: 1rem
    flex-wrap: wrap
.awards-header h1, .awards-event-title h2
    margin: 0
.awards-header p, .awards-event-title span
    color: var(--secondary-text-color)
.awards-controls
    display: flex
    gap: .5rem
    select
        padding: .65rem
        border: 1px solid var(--neutral-shade-two)
        border-radius: .5rem
        background: var(--neutral-shade-one)
        color: var(--main-text-color)
.awards-view
    margin: 1rem 0
    button
        padding: .5rem .75rem
        border: 1px solid var(--neutral-shade-two)
        border-radius: .5rem
        background: transparent
        color: var(--main-text-color)
        cursor: pointer
        &.active
            background: var(--neutral-shade-two)
.awards-category
    margin: 1.25rem 0
    padding: 1rem
    border: 1px solid var(--neutral-shade-two)
    border-radius: .8rem
    background: var(--neutral-shade-one)
    h3
        margin: 0 0 .75rem
.awards-result
    display: flex
    gap: 1rem
    padding: .5rem 0
    border-top: 1px solid var(--neutral-shade-two)
.awards-status
    min-width: 5rem
    color: var(--secondary-text-color)
    &.win, &.award
        color: var(--accent-color)
.awards-works
    display: flex
    flex-direction: column
    flex-wrap: wrap
    gap: .4rem
    button
        border: 0
        padding: 0
        background: transparent
        color: var(--accent-color)
        font: inherit
        cursor: pointer
        text-align: left
    small
        color: var(--main-text-color)
.awards-recipients
    font-weight: 600
    button
        border: 0
        padding: 0
        background: transparent
        color: var(--accent-color)
        font: inherit
        font-weight: inherit
        cursor: pointer
.awards-message
    color: var(--secondary-text-color)
</style>
