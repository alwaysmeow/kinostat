<template>
    <section v-if="showSkeleton" class="award-summary" role="status" aria-label="Loading awards">
        <div class="award-summary-icons">
            <div class="award-summary-icons-track" aria-hidden="true">
                <div v-for="definition in definitions" :key="definition.key" class="award-summary-count award-summary-placeholder">
                    <span :class="['award-summary-icon', `award-summary-icon--${definition.key}`]"></span>
                    <span class="award-summary-placeholder-number"></span>
                </div>
            </div>
        </div>
    </section>
    <section v-else-if="entries.length" class="award-summary" aria-label="Awards">
        <div class="award-summary-icons">
            <div class="award-summary-icons-track">
                <button
                    v-for="entry in entries"
                    :key="entry.key"
                    type="button"
                    :class="['award-summary-count', `award-summary-count--${entry.kind}`, { active: selectedKey === entry.key }]"
                    :disabled="props.type === 'person' && entry.awards.length === 0"
                    :aria-label="props.type === 'person'
                        ? `${entry.organization}: ${entry.awards.length} of ${entry.careerTotal} career ${entry.kind === 'win' ? 'wins' : 'nominations'} for rated films`
                        : `${entry.organization}: ${entry.awards.length} ${entry.kind === 'win' ? 'wins' : 'nominations'}`"
                    :aria-expanded="selectedKey === entry.key"
                    @click="selectedKey = selectedKey === entry.key ? null : entry.key"
                >
                    <span :class="['award-summary-icon', `award-summary-icon--${entry.icon}`]" aria-hidden="true"></span>
                    <span v-if="props.type === 'person'" class="award-summary-fraction" aria-hidden="true">
                        <span class="award-summary-fraction-top">{{ entry.awards.length }}</span>
                        <span class="award-summary-fraction-slash">⁄</span>
                        <span class="award-summary-fraction-bottom">{{ entry.careerTotal }}</span>
                    </span>
                    <span v-else class="award-summary-number">×{{ entry.awards.length }}</span>
                </button>
            </div>
        </div>
        <div v-if="selectedEntry" class="award-summary-details">
            <div v-if="props.type === 'person'" class="award-summary-details-heading">
                <strong>{{ selectedEntry.organization }}</strong>
                <span>{{ selectedEntry.kind === "win" ? "Winner" : "Nominee" }}</span>
            </div>
            <div v-for="group in selectedYearGroups" :key="group.year" class="award-summary-year-group">
                <div v-if="props.type === 'film'" class="award-summary-details-heading">
                    <strong>{{ selectedEntry.organization }}<span v-if="group.year"> · {{ group.year }}</span></strong>
                    <span>{{ selectedEntry.kind === "win" ? "Winner" : "Nominee" }}</span>
                </div>
                <template v-if="props.type === 'person'">
                    <h4 v-if="group.films.length === 1">
                        {{ group.year || "Year unknown" }}<span v-if="group.films[0].title"> · {{ group.films[0].title }}</span>
                    </h4>
                    <h4 v-else>{{ group.year || "Year unknown" }}</h4>
                    <div v-for="film in group.films" :key="film.title" class="award-summary-film-group">
                        <h5 v-if="group.films.length > 1">{{ film.title || "Film unknown" }}</h5>
                        <ul>
                            <li v-for="award in film.awards" :key="award.id">{{ award.category }}</li>
                        </ul>
                    </div>
                </template>
                <ul v-else>
                    <li v-for="award in group.awards" :key="award.id">
                        <span class="award-summary-category">{{ award.category }}</span>
                        <span v-if="showContext(award)" class="award-summary-context">{{ award.context }}</span>
                    </li>
                </ul>
            </div>
        </div>
    </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";

type Award = { id: string; organization: string; status: "win" | "award" | "nomination"; category: string; year: number; context: string | null };

const props = defineProps<{ type: "film" | "person"; id: number | null; items?: Award[]; loading?: boolean; userId?: string | number }>();
const personLoading = ref(false);
const awards = ref<Award[]>([]);
const careerCounts = ref<Record<string, { win: number; nomination: number }>>({});
const selectedKey = ref<string | null>(null);
const definitions = [
    { key: "oscars", organization: "Academy Awards" },
    { key: "cannes", organization: "Cannes Film Festival" },
] as const;

const entries = computed(() => definitions.flatMap((definition) => {
    const records = (props.type === "film" ? props.items ?? [] : awards.value).filter((award) => award.organization === definition.organization);
    return ([
        { key: `${definition.key}-win`, icon: definition.key, organization: definition.organization, kind: "win" as const, careerTotal: careerCounts.value[definition.organization]?.win ?? 0, awards: records.filter((award) => award.status === "win" || award.status === "award") },
        { key: `${definition.key}-nomination`, icon: definition.key, organization: definition.organization, kind: "nomination" as const, careerTotal: careerCounts.value[definition.organization]?.nomination ?? 0, awards: records.filter((award) => award.status === "nomination") },
    ]).filter((entry) => entry.awards.length > 0 || (props.type === "person" && entry.careerTotal > 0));
}));
const showSkeleton = computed(() => !entries.value.length && (props.loading || personLoading.value));
const selectedEntry = computed(() => entries.value.find((entry) => entry.key === selectedKey.value) ?? null);
const selectedYearGroups = computed(() => {
    const groups = new Map<number, Award[]>();
    for (const award of selectedEntry.value?.awards ?? []) {
        const group = groups.get(award.year) ?? [];
        group.push(award);
        groups.set(award.year, group);
    }
    return [...groups].sort(([left], [right]) => right - left).map(([year, groupedAwards]) => {
        const films = new Map<string, Award[]>();
        for (const award of groupedAwards) {
            const title = award.context ?? "";
            const filmAwards = films.get(title) ?? [];
            filmAwards.push(award);
            films.set(title, filmAwards);
        }
        return { year, awards: groupedAwards, films: [...films].map(([title, filmAwards]) => ({ title, awards: filmAwards })) };
    });
});
const showContext = (award: Award) => Boolean(award.context) &&
    (props.type === "person" || /\b(actor|actress|acting|performance|performer)\b/i.test(award.category));

watch(() => [props.type, props.id, props.userId] as const, async (_value, _oldValue, onCleanup) => {
    personLoading.value = false;
    awards.value = [];
    careerCounts.value = {};
    selectedKey.value = null;
    if (props.type === "film") return;
    if (!props.id || (props.type === "person" && !props.userId)) return;
    const controller = new AbortController();
    personLoading.value = true;
    onCleanup(() => controller.abort());
    try {
        const userQuery = props.type === "person" ? `&user_id=${encodeURIComponent(String(props.userId))}` : "";
        const response = await fetch(`/api/awards?type=${props.type}&id=${props.id}${userQuery}`, { signal: controller.signal });
        if (!response.ok) return;
        const result = await response.json() as { awards: Award[]; careerCounts?: Record<string, { win: number; nomination: number }> };
        if (!controller.signal.aborted) {
            awards.value = result.awards;
            careerCounts.value = result.careerCounts ?? {};
        }
    } catch (error) {
        if (!controller.signal.aborted) console.error("Could not load awards", error);
    } finally {
        if (!controller.signal.aborted) personLoading.value = false;
    }
}, { immediate: true });
</script>

<style lang="sass" scoped>
.award-summary
    width: 100%
    min-width: 0
    box-sizing: border-box
    padding: 1rem
    border: 1px solid var(--neutral-shade-two)
    border-radius: 0.85rem
    background: var(--neutral-shade-one)

.award-summary-icons
    overflow-x: auto
    overflow-y: hidden
    scrollbar-width: thin
    overscroll-behavior-x: contain

.award-summary-icons-track
    display: flex
    align-items: center
    justify-content: center
    width: max-content
    min-width: 100%
    gap: 0.65rem

.award-summary-count
    display: flex
    align-items: center
    flex: 0 0 auto
    min-width: 0
    line-height: 1.2
    gap: 0.25rem
    padding: 0.45rem 0.65rem
    border: 0
    border-radius: 0.5rem
    background: transparent
    font: inherit
    cursor: pointer

    &:not(:disabled):hover, &.active
        background: var(--neutral-shade-two)

    &:disabled
        opacity: 1
        cursor: default

    &:focus-visible
        outline: 2px solid var(--main-text-color)
        outline-offset: 2px

.award-summary-placeholder
    cursor: default
    filter: grayscale(1)
    opacity: 0.45
    animation: award-summary-pulse 1.4s ease-in-out infinite alternate

    @media (prefers-reduced-motion: reduce)
        animation: none

.award-summary-placeholder-number
    width: 1.5rem
    height: 0.65rem
    border-radius: 0.25rem
    background: currentColor

@keyframes award-summary-pulse
    from
        opacity: 0.25
    to
        opacity: 0.55

.award-summary-number
    font-size: 1rem
    font-weight: 400
    white-space: nowrap

.award-summary-fraction
    display: inline-flex
    align-items: center
    flex: 0 0 auto
    gap: 0.02rem
    min-height: 2rem
    font-variant-numeric: tabular-nums
    color: currentColor

.award-summary-fraction-top, .award-summary-fraction-bottom
    font-size: 0.88rem
    line-height: 1

.award-summary-fraction-top
    transform: translateY(-0.38rem)

.award-summary-fraction-bottom
    transform: translateY(0.38rem)

.award-summary-fraction-slash
    font-size: 1.55rem
    line-height: 1
    color: currentColor

.award-summary-count--win
    color: #d7b765

.award-summary-count--nomination
    color: #a4a4a4

.award-summary-icon
    display: block
    width: 2.5rem
    height: 3.25rem
    background: currentColor

.award-summary-icon--oscars
    mask: url('../../assets/oscar.svg') center / contain no-repeat

.award-summary-icon--cannes
    mask: url('../../assets/palme-dor.svg') center / contain no-repeat

.award-summary-details
    margin: 1rem 0 0
    padding: 1rem 0 0
    border-top: 1px solid var(--neutral-shade-two)

.award-summary-details-heading
    display: flex
    justify-content: space-between
    gap: 0.75rem
    margin-bottom: 0.75rem
    font-size: 0.82rem

    strong
        font-weight: 600

    span
        color: var(--secondary-text-color)

.award-summary-details ul
    display: flex
    flex-direction: column
    gap: 0.5rem
    margin: 0
    padding: 0
    list-style: none

.award-summary-year-group + .award-summary-year-group
    margin-top: 1rem

.award-summary-year-group h4
    margin: 0 0 0.5rem
    color: var(--secondary-text-color)
    font-size: 0.78rem
    font-weight: 500

.award-summary-film-group + .award-summary-film-group
    margin-top: 0.65rem

.award-summary-film-group h5
    margin: 0 0 0.3rem
    font-size: 0.82rem
    font-weight: 500

.award-summary-details li
    color: var(--main-text-color)
    font-size: 0.82rem
    line-height: 1.4

.award-summary-category, .award-summary-context
    display: block

.award-summary-context
    margin-top: 0.15rem
    color: var(--secondary-text-color)

</style>
