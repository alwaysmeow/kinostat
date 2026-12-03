<template>
    <div class="toolbar">
        <v-text-field
            class="toolbar-input"
            clearable
            prepend-inner-icon="$search"
            v-model="searchLine"
            variant="outlined"
            density="comfortable"
            hide-details
            @update:modelValue="onSearchLineChange"
        ></v-text-field>
        <v-select
            class="toolbar-input"
            v-model="selectedSortType"
            :items="sortTypeList"
            item-title="title"
            item-value="index"
            prepend-inner-icon="$sort"
            variant="outlined"
            density="comfortable"
            hide-details
            @update:modelValue="setCompareFunction"
        ></v-select>
        <v-btn
            :class="['toolbar-input', 'toolbar-btn', cssActiveFilterTabClass]"
            icon="$filter"
            variant="flat"
            density="comfortable"
            hide-details
            @click="handleFilter"
        ></v-btn>
    </div>
</template>

<script lang="ts">
import { Options, mixins } from "vue-class-component";
import StoreMixin from "../../mixins/store.mixin";

import { SortOrder, InfoTabStatus } from "../../common/types";
import type { SortType, iToolbar } from "../../common/types";

type PropsType = {
    modelValue: iToolbar;
    sortTypes: SortType[];
    type: string;
};

@Options({
    props: {
        modelValue: { type: Object, required: true },
        sortTypes: { type: Array<SortType>, default: [] },
        type: { type: String, default: "default" },
    },
    emits: ["update:modelValue"],
})
class ToolbarComponent extends mixins(StoreMixin) {
    declare $props: PropsType;

    searchLine: string = "";

    selectedSortType: number = 0;

    get sortTypeList() {
        return this.$props.sortTypes.map((item, index) => ({ ...item, index }));
    }

    get cssActiveFilterTabClass() {
        if (this.infoTabStatus === InfoTabStatus.Filter) {
            return "toolbar-filter-active";
        }
        return "";
    }

    created() {
        this.setCompareFunction(this.selectedSortType);
    }

    setCompareFunction(value: number) {
        const sortType = this.$props.sortTypes[value];

        const compare = (a: number, b: number) => {
            if (a < b) {
                return sortType.order === SortOrder.Ascending ? -1 : 1;
            }
            if (a > b) {
                return sortType.order === SortOrder.Ascending ? 1 : -1;
            }
            return 0;
        };

        switch (sortType.type) {
            case "string":
                const attr = sortType.attribute;
                this.$props.modelValue.compareFunction = (a: any, b: any) =>
                    a[attr]?.localeCompare(b[attr], "ru") || 0;
                break;
            case "length":
                this.$props.modelValue.compareFunction = (a: any, b: any) =>
                    compare(
                        a[sortType.attribute].length,
                        b[sortType.attribute].length
                    );
                break;
            default:
                this.$props.modelValue.compareFunction = (a: any, b: any) =>
                    compare(a[sortType.attribute], b[sortType.attribute]);
        }
    }

    handleFilter() {
        if (this.infoTabStatus === InfoTabStatus.Filter) {
            this.setNoneInfoTab();
        } else {
            this.setInfoTab(InfoTabStatus.Filter);
        }
    }

    onSearchLineChange(value: string) {
        this.$props.modelValue.searchLine =
            value?.trim().toLocaleLowerCase() || "";
    }
}

export default ToolbarComponent;
</script>

<style lang="sass">
.toolbar
    display: flex
    gap: 1rem

.toolbar-input
    flex: 1 1 0
    min-width: 0
    height: 100%
    background-color: var(--neutral-shade-one)
    border-radius: 1em

    .v-field__outline
        display: none

    svg
        fill: var(--main-text-color)

button.v-btn.toolbar-btn
    flex: 0 0 52px
    position: relative
    top: 0
    bottom: 0
    height: auto
    padding: 0 1.5em

    &.toolbar-filter-active
        background-color: var(--main-text-color)

        svg
            fill: var(--neutral-shade-one)

@media (max-width: 720px)
    .toolbar
        flex-wrap: wrap

    .toolbar-input
        flex-basis: calc(50% - 0.5rem)
</style>
