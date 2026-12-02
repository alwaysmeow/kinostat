import { Vue } from "vue-class-component";
import type { Vote, Film, Person, PersonRole, FilmAttribute } from "../common/types";

export default class QueryMixin extends Vue {
    async getFilmQuery(id: number): Promise<Film | null> {
        const response = await fetch(`/api/films/${id}`);
        return response.ok ? response.json() : null;
    }

    async getPersonQuery(id: number, userId: string, role: PersonRole): Promise<Person | null> {
        const URL = `api/object?type=person&id=${id}&user_id=${encodeURIComponent(userId)}&role=${role}`;
        const response = await fetch(URL);
        if (!response.ok) return null;
        const data = await response.json();
        return data.person ?? null;
    }

    async getPersonRolesQuery(id: number, userId: string): Promise<PersonRole[]> {
        const URL = `/api/person-roles?id=${id}&user_id=${encodeURIComponent(userId)}`;
        const response = await fetch(URL);
        if (!response.ok) throw new Error(`Request ${URL} execution failed: ${response.status}`);
        return response.json();
    }

    async getVotes(userId: string | number): Promise<Vote[]> {
        const response = await fetch(`/api/users/${encodeURIComponent(userId)}/ratings`);
        if (!response.ok) throw new Error("Could not load ratings");
        const rows: Vote[] = await response.json();
        return rows.map((vote, num) => ({ ...vote, num }));
    }

    async getActorsQuery(userId: string | number): Promise<Person[]> {
        const URL = `api/actors?user_id=${userId}`;
        const response = await fetch(URL);
        return response.json();
    }

    async getPeopleQuery(userId: string | number, role: PersonRole): Promise<Person[]> {
        const URL = `/api/people?user_id=${encodeURIComponent(String(userId))}&role=${role}`;
        const response = await fetch(URL);
        if (!response.ok) throw new Error(`Request ${URL} execution failed: ${response.status}`);
        return response.json();
    }

    async getDirectorsQuery(userId: string | number): Promise<Person[]> {
        const URL = `api/directors?user_id=${userId}`;
        const response = await fetch(URL);
        return response.json();
    }

    async getCountriesQuery(userId: string | number): Promise<FilmAttribute[]> {
        const URL = `api/countries?user_id=${userId}`;
        const response = await fetch(URL);
        return response.json();
    }

    async getGenresQuery(userId: string | number): Promise<FilmAttribute[]> {
        const URL = `api/genres?user_id=${userId}`;
        const response = await fetch(URL);
        return response.json();
    }
}
