<template>
    <section class="achievements-tab">
        <h1>Achievements</h1>
        <p v-if="loading">Loading achievements…</p>
        <p v-else-if="error" role="alert">{{ error }}</p>
        <div v-else class="achievement-list">
            <article v-for="item in achievements" :key="item.id" :class="['achievement', { earned: isEarned(item) }]">
                <div class="icon-slot" aria-hidden="true">
                    <v-icon class="achievement-icon" :icon="achievementIcons[item.id] ?? mdiMedal" size="40" />
                </div>
                <div class="achievement-copy">
                    <h2>{{ item.title }}<span v-if="isEarned(item) && item.thresholds.length > 1" class="degree">&nbsp;{{ degree(item) }}</span></h2>
                    <p>{{ item.description }}</p>
                    <details v-if="isEarned(item) && item.evidence?.length" class="achievement-evidence">
                        <summary>Why earned</summary>
                        <ul>
                            <li v-for="(entry, index) in item.evidence" :key="index">
                                <button v-if="entry.filmId" type="button" @click="openFilm(entry.filmId)">{{ entry.label }}</button>
                                <span v-else>{{ entry.label }}</span>
                            </li>
                        </ul>
                    </details>
                </div>
            </article>
        </div>
    </section>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import {
    mdiAccountConvert, mdiAccountGroup, mdiAccountStar, mdiAccountSwitch, mdiAccountTie,
    mdiAlphabetical, mdiCalendarRange, mdiContentDuplicate, mdiEarth, mdiFilmstrip,
    mdiMedal, mdiMovieOpen, mdiShape, mdiTimeline, mdiVideoVintage,
} from "@mdi/js";
import { InfoTabStatus } from "../../common/types";
import useInterface from "../../store/interface";

type Achievement = { id: string; title: string; description: string; thresholds: number[]; progress: number; evidence?: Array<{ label: string; filmId?: number }> };
const props = defineProps<{ userId: string | number }>();
const achievements = ref<Achievement[]>([]);
const loading = ref(false);
const error = ref("");
const numerals = ["I", "II", "III"];
const achievementIcons: Record<string, string> = {
    films: mdiFilmstrip,
    countries: mdiEarth,
    genres: mdiShape,
    decades: mdiCalendarRange,
    director: mdiAccountTie,
    "century-apart": mdiTimeline,
    "deja-vu": mdiContentDuplicate,
    "silent-era": mdiVideoVintage,
    "alphabet-cinema": mdiAlphabetical,
    "one-man-band": mdiAccountStar,
    "alter-ego": mdiAccountConvert,
    "role-reversal": mdiAccountSwitch,
    "the-reunion": mdiAccountGroup,
    "double-feature": mdiMovieOpen,
};
function earnedCount(item: Achievement) { return item.thresholds.filter(value => item.progress >= value).length; }
function isEarned(item: Achievement) { return earnedCount(item) > 0; }
function degree(item: Achievement) { return numerals[earnedCount(item) - 1]; }
function openFilm(id: number) { useInterface().setInfoTab(InfoTabStatus.Film, id); }
watch(() => props.userId, async (userId, _old, onCleanup) => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    loading.value = true; error.value = "";
    try {
        const response = await fetch(`/api/users/${encodeURIComponent(userId)}/achievements`, { signal: controller.signal });
        if (!response.ok) throw new Error("Could not load achievements");
        const data = await response.json() as Achievement[];
        if (!controller.signal.aborted) achievements.value = data;
    } catch (cause) {
        if (!controller.signal.aborted) error.value = cause instanceof Error ? cause.message : "Could not load achievements";
    } finally { if (!controller.signal.aborted) loading.value = false; }
}, { immediate: true });
</script>

<style lang="sass" scoped>
.achievements-tab
    max-width: 760px
    margin: 0 auto
    padding: 1.5rem
    h1
        margin: 0 0 1.5rem
.achievement-list
    border-top: 1px solid rgba(255, 255, 255, 0.12)
.achievement
    display: flex
    align-items: flex-start
    gap: 1rem
    padding: 1rem 0
    border-bottom: 1px solid rgba(255, 255, 255, 0.12)
    .icon-slot
        flex: 0 0 3.5rem
        width: 3.5rem
        height: 3.5rem
        display: grid
        place-items: center
        align-self: flex-start
    .achievement-icon
        color: #777
    &.earned .achievement-icon
        color: #d7b76b
.achievement-copy
    min-width: 0
    h2
        margin: 0
        font-size: 1.15rem
        font-weight: 600
    p
        margin: 0.35rem 0 0
        color: var(--secondary-text-color)
.achievement-evidence
    margin-top: 0.55rem
    summary
        width: fit-content
        cursor: pointer
        color: var(--secondary-text-color)
        font-size: 0.85rem
        list-style: none
        &::-webkit-details-marker
            display: none
        &::before
            content: '›'
            display: inline-block
            margin-right: 0.4rem
            transition: transform 0.15s
        &:hover
            color: var(--main-text-color)
    &[open] summary::before
        transform: rotate(90deg)
    ul
        margin: 0.5rem 0 0 0.15rem
        padding: 0 0 0 0.8rem
        border-left: 1px solid rgba(255, 255, 255, 0.12)
        list-style: none
        max-height: 16rem
        overflow-y: auto
        color: var(--secondary-text-color)
    li + li
        margin-top: 0.3rem
    button
        padding: 0
        border: 0
        background: transparent
        color: var(--main-text-color)
        font: inherit
        text-align: left
        cursor: pointer
        &:hover
            color: var(--accent-color)
</style>
