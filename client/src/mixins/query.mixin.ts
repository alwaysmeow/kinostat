import { Vue } from "vue-class-component";
import type { Vote, Film, Person, PersonRole, FilmAttribute } from "../common/types";

export enum QueryObjectType {
    Film = "film",
    Person = "person",
    Series = "series",
}

export default class QueryMixin extends Vue {
    async getObjectQuery<T>(
        objectType: QueryObjectType | string,
        id: number
    ): Promise<T | null> {
        const URL = `api/object?type=${objectType}&id=${id}`;

        try {
            const response = await fetch(URL);
            if (!response.ok) {
                throw new Error(
                    `Request ${URL} execution failed: ${response.status}`
                );
            }
            const data = await response.json();
            if (data.type === "captcha") {
                throw new Error(`Request ${URL} failed by timeout`);
            }
            switch (objectType) {
                case QueryObjectType.Film:
                    return data.film;
                case QueryObjectType.Person:
                    return data.person;
                default:
                    return data;
            }
        } catch (error) {
            console.error(error);
        }
        return null;
    }

    getFilmQuery(id: number): Promise<Film | null> {
        return this.getObjectQuery<Film>(QueryObjectType.Film, id);
    }

    async getFilmsQuery(userId: string | number): Promise<Film[]> {
        const URL = `/api/films?user_id=${userId}`;
        const response = await fetch(URL);
        if (!response.ok) {
            throw new Error(`Request ${URL} execution failed: ${response.status}`);
        }
        return response.json();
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
        const URL = `/api/votes?user_id=${userId}`;
        const response: Vote[] = await fetch(URL).then((response) =>
            response.json()
        );

        const votes: Vote[] = response.map((item) => {
            const altMatch = item.alt.match(/^(.*)\s+\((\d{4})\)$/);
            const title = altMatch?.[1] ?? item.alt;
            const year = Number(altMatch?.[2]);
            const [, type, id] = item.url.split("/");
            return {
                ...item,
                filmId: Number(id),
                year,
                title,
                type,
            };
        });

        return votes;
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
