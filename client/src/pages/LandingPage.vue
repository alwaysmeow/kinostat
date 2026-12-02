<template>
    <main class="landing-page">
        <section class="landing-content" aria-labelledby="landing-title">
            <div class="landing-logo" aria-hidden="true"></div>
            <h1 id="landing-title">frames.</h1>
            <p class="landing-description">Explore the patterns in your Letterboxd ratings: films, people, genres, countries, and years.</p>
            <form class="landing-profile-form" @submit.prevent="$emit('open-profile')">
                <label for="landing-username">Letterboxd username</label>
                <div class="landing-form-row">
                    <input id="landing-username" v-model.trim="username" type="text" autocomplete="username" placeholder="username" required />
                    <button type="submit" :disabled="loading">{{ loading ? "Loading…" : "View profile" }}</button>
                </div>
            </form>
            <div class="landing-secondary">
                <span>Or use your own data</span>
                <button type="button" @click="$emit('show-import')">Import Letterboxd ZIP →</button>
            </div>
        </section>
    </main>
</template>

<script setup lang="ts">
const username = defineModel<string>("username", { required: true });
defineProps<{ loading: boolean }>();
defineEmits<{ "open-profile": []; "show-import": [] }>();
</script>

<style scoped>
.landing-page { display: grid; place-items: center; box-sizing: border-box; width: min(100% - 2rem, 1440px); min-height: calc(100svh - 72px); margin: 0 auto; }
.landing-content { box-sizing: border-box; width: min(100%, 560px); padding: 4rem 0 6rem; text-align: center; }
.landing-logo { width: 5rem; height: 5rem; margin: 0 auto 2.5rem; background: currentColor; mask: url('../assets/ribbon-logo.svg') center / contain no-repeat; }
.landing-content h1 { margin: 0; color: var(--main-text-color); font-size: clamp(2.4rem, 4vw, 3.5rem); font-weight: 650; line-height: 1.12; letter-spacing: -0.04em; }
.landing-description { margin: 1.25rem 0 3rem; color: var(--secondary-text-color); font-size: 1rem; line-height: 1.65; }
.landing-profile-form { text-align: left; }
.landing-profile-form label { display: block; margin-bottom: 0.65rem; font-size: 0.9rem; font-weight: 600; }
.landing-form-row { display: flex; gap: 0.65rem; }
.landing-form-row input { box-sizing: border-box; flex: 1; min-width: 0; height: 50px; padding: 0 1rem; border: 0; border-radius: 1em; outline: none; background: var(--neutral-shade-one); color: var(--main-text-color); font: inherit; }
.landing-form-row input:focus-visible { outline: 2px solid var(--neutral-shade-two); outline-offset: 2px; }
.landing-form-row input::placeholder { color: #888; }
.landing-form-row button { min-width: 130px; padding: 0 1rem; border: 0; border-radius: 1em; background: var(--neutral-shade-two); color: var(--main-text-color); font: inherit; font-weight: 700; cursor: pointer; }
.landing-form-row button:hover { background: #666; }
.landing-form-row button:focus-visible, .landing-secondary button:focus-visible { outline: 2px solid var(--main-text-color); outline-offset: 3px; }
.landing-form-row button:disabled { opacity: 0.6; cursor: wait; }
.landing-secondary { display: flex; justify-content: center; flex-wrap: wrap; gap: 0.4rem; margin-top: 1.4rem; color: var(--secondary-text-color); font-size: 0.9rem; }
.landing-secondary button { padding: 0; border: 0; background: none; color: var(--main-text-color); font: inherit; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
@media (max-width: 640px) {
    .landing-content { padding: 3rem 0 4rem; }
    .landing-logo { width: 4rem; height: 4rem; margin-bottom: 2rem; }
    .landing-description { margin-bottom: 2.5rem; }
    .landing-form-row { flex-direction: column; }
    .landing-form-row button { min-height: 50px; }
}
</style>
