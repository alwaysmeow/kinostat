import { defineStore } from 'pinia';
import { type PersonRole, type Vote, type Film, type Person, type FilmAttribute } from '../common/types';

interface StatisticStore {
    userId: string,
    votes: Vote[],
    films: Film[],
    people: Record<PersonRole, Person[]>,
    countries: FilmAttribute[],
    genres: FilmAttribute[],
}

const useStatistic = defineStore('statistic', {
    state: (): StatisticStore => ({
        userId: "",
        votes: [],
        films: [],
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
        setFilms(films: Film[]) {
            this.films = films;
        },
        addFilm(film: Film) {
            const index = this.films.findIndex((item) => item.id === film.id);
            if (index === -1) this.films.push(film);
            else this.films[index] = film;
        },
        setPeople(role: PersonRole, people: Person[]) {
            this.people[role] = people;
        },
        addPerson(role: PersonRole, person: Person) {
            const index = this.people[role].findIndex((item) => item.id === person.id);
            if (index === -1) this.people[role].push(person);
            else this.people[role][index] = person;
        },
    }
})

export default useStatistic;
