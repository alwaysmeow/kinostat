import { Vue } from "vue-class-component";
import useStatistic from "../store/statistic";
import {
    type Vote,
    type Film,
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

    get films(): Film[] {
        const store = useStatistic();
        return store.films;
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

    addPerson(role: PersonRole, person: Person): void {
        useStatistic().addPerson(role, person);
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

    addFilm(film: Film): void {
        const store = useStatistic();
        store.addFilm(film);
    }

    setFilms(films: Film[]): void {
        useStatistic().setFilms(films);
    }

    setActors(actors: Person[]): void {
        useStatistic().setPeople("actor", actors);
    }

    setDirectors(directors: Person[]): void {
        useStatistic().setPeople("director", directors);
    }

    getFilm(id: number): Film | undefined {
        const store = useStatistic();
        return store.films.find((film) => film.id === id);
    }

    setPersonAttributes(
        list: PersonRole,
        id: number,
        attributes: Partial<Person>
    ): void {
        const store = useStatistic();
        const personIndex = store.people[list].findIndex((person) => person.id === id);
        if (personIndex !== -1) {
            store.$patch((state) => {
                    state.people[list][personIndex] = {
                    ...state.people[list][personIndex],
                    ...attributes,
                };
            });
        }
    }

    addDirector(director: Person): void {
        this.addPerson("director", director);
    }

    getDirector(id: number): Person | undefined {
        return this.getPersonByRole("director", id);
    }

    setDirectorAttributes(id: number, attributes: Partial<Person>): void {
        this.setPersonAttributes("director", id, attributes);
    }

    addActor(actor: Person): void {
        this.addPerson("actor", actor);
    }

    getActor(id: number): Person | undefined {
        return this.getPersonByRole("actor", id);
    }

    setActorAttributes(id: number, attributes: Partial<Person>): void {
        this.setPersonAttributes("actor", id, attributes);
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

    getFilterRanges() {
        const store = useFilters();
        return {
            earliestFilmYear: store.earliestFilmYear,
            actorsBirthYears: [
                store.minActorBirthYear,
                store.maxActorBirthYear,
            ],
            directorsBirthYears: [
                store.minDirectorBirthYear,
                store.maxDirectorBirthYear,
            ],
            maxActorsFilms: store.maxDirectorFilms,
            maxDirectorFilms: store.maxDirectorFilms,
        };
    }
}
