<template>
    <main class="import-page">
        <button class="back-button" type="button" @click="$emit('back')">← Back</button>
        <div class="import-panel">
            <p class="eyebrow">LETTERBOXD DATA</p>
            <h1>Import your ratings</h1>
            <ol>
                <li>Sign in to Letterboxd.</li>
                <li>
                    Open the
                    <a href="https://letterboxd.com/user/exportdata/" target="_blank" rel="noopener noreferrer">
                        data export page
                    </a>.
                </li>
                <li>Request and download the ZIP archive.</li>
                <li>Upload the ZIP below. Your username will be detected automatically.</li>
            </ol>
            <label class="archive-button import-upload" :class="{ disabled: loading }">
                <input
                    type="file"
                    accept=".zip,application/zip"
                    :disabled="loading"
                    @change="$emit('upload', $event)"
                />
                {{ loading ? "Importing…" : "Choose Letterboxd ZIP" }}
            </label>
        </div>
    </main>
</template>

<script setup lang="ts">
defineProps<{ loading: boolean }>();
defineEmits<{ back: []; upload: [event: Event] }>();
</script>

<style scoped>
.archive-button {
    border: 1px solid #777;
    border-radius: 0.6rem;
    padding: 0.6rem 0.8rem;
    cursor: pointer;
    white-space: nowrap;
}
.archive-button input { display: none; }
.archive-button.disabled { cursor: wait; opacity: 0.55; }
.import-page { width: min(100% - 2rem, 760px); margin: 0 auto; padding: 3rem 0; }
.back-button { border: 0; background: none; color: #aaa; cursor: pointer; font: inherit; }
.import-panel {
    margin-top: 2rem;
    padding: clamp(1.5rem, 5vw, 3.5rem);
    border: 1px solid #444;
    border-radius: 1rem;
    background: #222;
    text-align: left;
}
.import-panel h1 { margin: 0 0 2rem; font-size: clamp(2rem, 5vw, 3.5rem); }
.import-panel ol { padding-left: 1.25rem; line-height: 1.6; }
.import-panel li + li { margin-top: 0.6rem; }
.import-panel a { color: #ff6a20; font-weight: 700; }
.eyebrow { color: #ff6a20; font-size: 0.75rem; font-weight: 800; letter-spacing: 0.12em; }
.import-upload { display: inline-block; margin-top: 1.5rem; padding: 0.85rem 1.2rem; background: #ff5500; border-color: #ff5500; color: white; font-weight: 800; }

</style>
