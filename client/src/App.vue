<template>
    <header class="app-header">
        <div class="app-brand" role="link" tabindex="0" aria-label="Frames — home" @click="goHome" @keydown.enter="goHome"><span class="app-brand-mark" aria-hidden="true"></span><span>frames</span></div>
        <div id="header-navigation" class="header-navigation"></div>
        <details ref="profileMenu" class="profile-menu">
            <summary>
                <v-icon icon="$account" size="28" />
                <span>{{ selectedUsername ? `@${selectedUsername}` : "Profile" }}</span>
            </summary>
            <div class="profile-menu-panel">
                <form class="switch-profile-form" @submit.prevent="openProfile">
                    <label for="profile-username">Open another profile</label>
                    <div>
                        <input id="profile-username" v-model.trim="username" placeholder="Letterboxd username" required />
                        <button type="submit" :disabled="loading">
                            {{ loading ? "Loading…" : "Open" }}
                        </button>
                    </div>
                </form>
                <button class="profile-menu-action" type="button" @click="showImportPage">
                    Import Letterboxd ZIP
                </button>
                <a
                    v-if="selectedUsername"
                    class="profile-menu-action"
                    :href="letterboxdProfileUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                >View profile on Letterboxd ↗</a>
            </div>
        </details>
    </header>
    <div v-if="error" class="profile-error">{{ error }}</div>
    <ImportPage v-if="isImportPage" :loading="loading" @back="leaveImportPage" @upload="importArchive" />
    <StatisticPage v-else-if="selectedUsername" :key="selectedUsername" :user-id="selectedUsername" />
    <LandingPage v-else v-model:username="username" :loading="loading" @open-profile="openProfile" @show-import="showImportPage" />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import ImportPage from "./pages/ImportPage.vue";
import LandingPage from "./pages/LandingPage.vue";
import StatisticPage from "./pages/StatisticPage.vue";

const username = ref("");
const selectedUsername = ref("");
const loading = ref(false);
const error = ref("");
const isImportPage = ref(window.location.pathname === "/import");
const profileMenu = ref<HTMLDetailsElement | null>(null);
const letterboxdProfileUrl = computed(() => `https://letterboxd.com/${selectedUsername.value}/`);

function goHome() {
    window.location.assign("/");
}

function closeProfileMenu() {
    if (profileMenu.value) profileMenu.value.open = false;
}

function showImportPage() {
    closeProfileMenu();
    error.value = "";
    isImportPage.value = true;
    window.history.pushState({}, "", "/import");
}

function leaveImportPage() {
    isImportPage.value = false;
    const url = selectedUsername.value ? `/?id=${encodeURIComponent(selectedUsername.value)}` : "/";
    window.history.pushState({}, "", url);
}

function handlePopState() {
    isImportPage.value = window.location.pathname === "/import";
}

async function openProfile() {
    loading.value = true;
    error.value = "";
    try {
        const normalized = username.value.replace(/^@/, "").toLocaleLowerCase();
        const response = await fetch(`/api/sync/${encodeURIComponent(normalized)}`, { method: "POST" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `Sync failed: ${response.status}`);
        selectedUsername.value = normalized;
        closeProfileMenu();
        isImportPage.value = false;
        const url = new URL(window.location.href);
        url.pathname = "/";
        url.searchParams.set("id", normalized);
        window.history.replaceState({}, "", url);
    } catch (cause) {
        error.value = cause instanceof Error ? cause.message : "Could not load profile";
    } finally {
        loading.value = false;
    }
}

onMounted(() => {
    window.addEventListener("popstate", handlePopState);
    if (isImportPage.value) return;
    const id = new URL(window.location.href).searchParams.get("id")?.trim();
    if (!id) return;
    username.value = id;
    void openProfile();
});

onBeforeUnmount(() => window.removeEventListener("popstate", handlePopState));

async function importArchive(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    loading.value = true;
    error.value = "";
    try {
        const response = await fetch("/api/import", {
            method: "POST",
            headers: { "Content-Type": "application/zip" },
            body: file,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `Import failed: ${response.status}`);
        const normalized = data.username;
        username.value = normalized;
        selectedUsername.value = "";
        await new Promise((resolve) => requestAnimationFrame(resolve));
        selectedUsername.value = normalized;
        isImportPage.value = false;
        const url = new URL(window.location.href);
        url.pathname = "/";
        url.searchParams.set("id", normalized);
        window.history.replaceState({}, "", url);
    } catch (cause) {
        error.value = cause instanceof Error ? cause.message : "Could not import archive";
    } finally {
        loading.value = false;
        input.value = "";
    }
}
</script>

<style scoped>
.app-header {
    box-sizing: border-box;
    width: min(100% - 2rem, 1440px);
    min-height: 72px;
    margin: 0 auto;
    position: sticky;
    top: 0;
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 2rem;
    border-bottom: 1px solid #3b3b3b;
    background: var(--background-color);
}

.app-brand {
    display: inline-flex;
    align-items: center;
    gap: 0.55rem;
    flex: 0 0 auto;
    font-size: 1.25rem;
    font-weight: 800;
    color: var(--main-text-color);
    cursor: pointer;
}
.app-brand:focus-visible { outline: 2px solid var(--main-text-color); outline-offset: 4px; border-radius: 0.25rem; }

.app-brand-mark {
    display: block;
    width: 1.55rem;
    height: 1.55rem;
    flex: 0 0 auto;
    background: currentColor;
    mask: url("./assets/ribbon-logo-small.svg") center / contain no-repeat;
}

.header-navigation { flex: 1; min-width: 0; }
.profile-menu { position: relative; flex: 0 0 auto; }
.profile-menu summary {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 48px;
    padding: 0 1rem;
    border-radius: 1em;
    background: var(--neutral-shade-one);
    font-weight: bold;
    cursor: pointer;
    list-style: none;
    user-select: none;
}
.profile-menu summary::-webkit-details-marker { display: none; }
.profile-menu summary:hover, .profile-menu[open] summary { background: var(--neutral-shade-two); }
.profile-menu-panel {
    position: absolute;
    top: calc(100% + 0.75rem);
    right: 0;
    width: 310px;
    padding: 1rem;
    border: 1px solid #555;
    border-radius: 0.8rem;
    background: #252525;
    box-shadow: 0 14px 36px #0008;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
}
.switch-profile-form label {
    display: block;
    margin-bottom: 0.5rem;
    color: #aaa;
    font-size: 0.8rem;
    font-weight: 700;
}
.switch-profile-form > div { display: flex; gap: 0.5rem; }
.switch-profile-form input, .switch-profile-form button {
    border: 0;
    border-radius: 1em;
    padding: 0.6rem 0.8rem;
    background: var(--neutral-shade-one);
    color: var(--main-text-color);
    font: inherit;
}
.switch-profile-form input { width: 100%; min-width: 0; }
.switch-profile-form input:focus { outline: 2px solid var(--neutral-shade-two); }
.switch-profile-form button { cursor: pointer; font-weight: bold; }
.switch-profile-form button:hover { background: var(--neutral-shade-two); }
.profile-menu-action {
    box-sizing: border-box;
    display: block;
    width: 100%;
    margin: 0;
    padding: 0.7rem 0.75rem;
    border: 0;
    border-radius: 1em;
    background: var(--neutral-shade-one);
    color: var(--main-text-color);
    font: inherit;
    font-weight: bold;
    text-align: center;
    text-decoration: none;
    cursor: pointer;
}
.profile-menu-action:hover { background: var(--neutral-shade-two); color: var(--main-text-color); }
.profile-error { margin: 1rem auto; color: #e93c3c; text-align: center; }
@media (max-width: 640px) {
    .app-header { flex-wrap: wrap; gap: 0.5rem; padding: 0.75rem 0; }
    .header-navigation { order: 3; flex-basis: 100%; }
    .profile-menu { margin-left: auto; }
    .profile-menu-panel { position: fixed; top: 4.5rem; right: 1rem; width: calc(100vw - 2rem); }

}
</style>
