import { Vue } from "vue-class-component";
import useStatistic from "../store/statistic";
import {
    type Vote,
    type Person,
    InfoTabStatus,
    type PersonRole,
    type iFilters,
    type FilmAttribute,
} from "../common/types";
import useInterface from "../store/interface";
import useFilters from "../store/filter";

export default class StoreMixin extends Vue {
    get userId(): string {
        return useStatistic().userId;
    }

    setUserId(userId: string | number): void {
        useStatistic().setUserId(userId);
    }

    get votes(): Vote[] {
        const store = useStatistic();
        return store.votes;
    }

    get actors(): Person[] {
        return useStatistic().people.actor;
    }

    get directors(): Person[] {
        return useStatistic().people.director;
    }

    getPeopleByRole(role: PersonRole): Person[] {
        return useStatistic().people[role];
    }

    getPersonByRole(role: PersonRole, id: number): Person | undefined {
        return useStatistic().people[role].find((person) => person.id === id);
    }

    setPeople(role: PersonRole, people: Person[]): void {
        useStatistic().setPeople(role, people);
    }

    get countries() {
        const store = useStatistic();
        return store.countries;
    }

    get genres() {
        const store = useStatistic();
        return store.genres;
    }

    setVotes(data: Vote[]): void {
        const store = useStatistic();
        store.setVotes(data);
    }

    setCountries(countries: FilmAttribute[]) {
        const store = useStatistic();
        store.countries = countries;
    }

    setGenres(genres: FilmAttribute[]) {
        const store = useStatistic();
        store.genres = genres;
    }

    get infoTabStatus() {
        const store = useInterface();
        return store.infoTabStatus;
    }

    get selectedObjectId() {
        const store = useInterface();
        return store.selectedObjectId;
    }

    get filmListSelection() {
        return useInterface().filmListSelection;
    }

    openFilmList(title: string, filmIds: number[]) {
        useInterface().setFilmList({ title, filmIds: [...filmIds] });
    }

    setInfoTabStatus(status: InfoTabStatus) {
        const store = useInterface();
        store.setInfoTabStatus(status);
    }

    setSelectedObjectId(id: number | null = null) {
        const store = useInterface();
        store.setSelectedObjectId(id);
    }

    setNoneInfoTab() {
        const store = useInterface();
        store.setNoneInfoTab();
    }

    setInfoTab(status: InfoTabStatus, objectId: number | null = null) {
        const store = useInterface();
        store.setInfoTab(status, objectId);
    }

    get filters() {
        const store = useFilters();
        return store.filters;
    }

    getDefaultFilters(): iFilters {
        const store = useFilters();
        return store.defaultFilters();
    }

    setDefaultFilters() {
        const store = useFilters();
        store.setDefaultFilters();
    }

    setFilters(filters: iFilters) {
        const store = useFilters();
        store.setFilters(filters);
    }

    fetchFilters(filters: iFilters) {
        const store = useFilters();
        store.fetchFilters(filters);
    }

    getMaxPersonFilms(role: PersonRole): number {
        return useFilters().maxPersonFilms[role];
    }

    setMaxPersonFilms(role: PersonRole, maximum: number): void {
        useFilters().setMaxPersonFilms(role, maximum);
    }
}
