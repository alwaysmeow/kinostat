import { defineStore } from 'pinia';
import { type PersonRole, type Vote, type Person, type FilmAttribute } from '../common/types';

interface StatisticStore {
    userId: string,
    votes: Vote[],
    people: Record<PersonRole, Person[]>,
    countries: FilmAttribute[],
    genres: FilmAttribute[],
}

const useStatistic = defineStore('statistic', {
    state: (): StatisticStore => ({
        userId: "",
        votes: [],
        people: { actor: [], director: [], writer: [], cinematographer: [], composer: [] },
        countries: [],
        genres: [],
    }),
    actions: {
        setUserId(userId: string | number) {
            this.userId = String(userId);
        },
        setVotes(data: Vote[]) {
            this.votes = data;
        },
        setPeople(role: PersonRole, people: Person[]) {
            this.people[role] = people;
        },
    }
})

export default useStatistic;
