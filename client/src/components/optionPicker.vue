<template>
    <div
        :class="['option-picker', { 'option-picker-fill': fill }]"
        role="radiogroup"
        :aria-label="ariaLabel"
    >
        <button
            v-for="option in options"
            :key="String(option.value)"
            type="button"
            role="radio"
            :aria-checked="modelValue === option.value"
            :tabindex="modelValue === option.value ? 0 : -1"
            :class="['option-picker-item', { active: modelValue === option.value }]"
            @click="$emit('update:modelValue', option.value)"
            @keydown="onKeydown($event, option.value)"
        >
            {{ option.label }}
        </button>
    </div>
</template>

<script setup lang="ts">
type OptionValue = string | number | null;
type Option = { label: string; value: OptionValue };

const props = withDefaults(defineProps<{
    modelValue: OptionValue;
    options: Option[];
    ariaLabel: string;
    fill?: boolean;
}>(), { fill: false });
const emit = defineEmits<{ 'update:modelValue': [value: OptionValue] }>();

function onKeydown(event: KeyboardEvent, value: OptionValue) {
    const direction = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!direction) return;
    event.preventDefault();
    const index = props.options.findIndex((option) => option.value === value);
    const next = props.options[(index + direction + props.options.length) % props.options.length];
    if (!next) return;
    emit('update:modelValue', next.value);
    const group = (event.currentTarget as HTMLElement).parentElement;
    (group?.children[(index + direction + props.options.length) % props.options.length] as HTMLElement)?.focus();
}
</script>

<style lang="sass" scoped>
.option-picker
    display: flex
    align-items: center
    gap: 0.25rem
    max-width: 100%
    overflow-x: auto
    padding: 0.2rem
    scrollbar-width: thin

    &.option-picker-fill
        width: 100%

.option-picker-item
    flex: 0 0 auto
    padding: 0.45rem 0.75rem
    border: 1px solid transparent
    border-radius: 0.55rem
    background: transparent
    color: var(--secondary-text-color)
    font: inherit
    font-size: 0.85rem
    font-weight: 600
    line-height: 1.25
    white-space: nowrap
    transition: color 0.15s ease, background 0.15s ease, border-color 0.15s ease

    &:hover:not(.active)
        color: var(--main-text-color)
        background: rgba(255, 255, 255, 0.08)

    &:focus-visible
        outline: 2px solid var(--kinopoisk-color)
        outline-offset: 2px

    &.active
        color: var(--main-text-color)
        background: rgba(255, 255, 255, 0.08)
        border-color: rgba(255, 255, 255, 0.18)

.option-picker-fill .option-picker-item
    flex: 1 1 0
</style>
