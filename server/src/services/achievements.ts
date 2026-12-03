import type { AppDatabase } from "../db.js";
import { parseJson } from "../types.js";
import { normalizeGenres } from "./genres.js";

type Film = { id: number; title: string; year: number | null; countries_json: string; genres_json: string };
type Credit = { filmId: number; personId: number; name: string; role: string };

export function getAchievements(db: AppDatabase, userId: string) {
  const films = db.prepare(`SELECT f.id, f.title, f.year, f.countries_json, f.genres_json
    FROM films f JOIN ratings r ON r.film_id = f.id WHERE r.user_id = ?`).all(userId) as Film[];
  const groups = {
    countries: new Map<string, number[]>(),
    genres: new Map<string, number[]>(),
    decades: new Map<string, number[]>(),
  };
  const titles = new Map<string, number[]>();
  const firstLetters = new Map<string, number>();
  for (const film of films) {
    const title = film.title.trim().toLocaleLowerCase();
    if (title) titles.set(title, [...(titles.get(title) ?? []), film.id]);
    const firstLetter = film.title.trim().charAt(0).toUpperCase();
    if (/^[A-Z]$/.test(firstLetter) && !firstLetters.has(firstLetter)) firstLetters.set(firstLetter, film.id);
    const countries = parseJson<string[]>(film.countries_json).map(name =>
      name.trim().toLocaleLowerCase() === "hong kong sar china" ? "Hong Kong" : name);
    const genres = normalizeGenres(parseJson<string[]>(film.genres_json));
    for (const [group, names] of [[groups.countries, countries], [groups.genres, genres]] as const) {
      for (const name of new Set(names.filter(Boolean))) group.set(name, [...(group.get(name) ?? []), film.id]);
    }
    if (film.year && film.year > 1800) {
      const decade = String(Math.floor(film.year / 10) * 10);
      groups.decades.set(decade, [...(groups.decades.get(decade) ?? []), film.id]);
    }
  }
  const credits = db.prepare(`SELECT fp.film_id AS filmId, p.id AS personId, p.name, fp.role
    FROM film_people fp JOIN people p ON p.id = fp.person_id
    JOIN ratings r ON r.film_id = fp.film_id
    WHERE r.user_id = ?`).all(userId) as Credit[];
  const liveActionIds = new Set(films.filter(film => {
    const genres = parseJson<string[]>(film.genres_json).map(genre => genre.trim().toLocaleLowerCase());
    return genres.length > 0 && !genres.some(genre => ["animation", "анимация", "мультфильм"].includes(genre));
  }).map(film => film.id));
  const directors = new Map<number, { name: string; films: Set<number> }>();
  const rolesByFilm = new Map<number, Map<number, Set<string>>>();
  const rolesByPerson = new Map<number, Map<string, Set<number>>>();
  for (const credit of credits) {
    if (!liveActionIds.has(credit.filmId)) continue;
    const filmRoles = rolesByFilm.get(credit.filmId) ?? new Map<number, Set<string>>();
    const roles = filmRoles.get(credit.personId) ?? new Set<string>();
    roles.add(credit.role);
    filmRoles.set(credit.personId, roles);
    rolesByFilm.set(credit.filmId, filmRoles);
    const personRoles = rolesByPerson.get(credit.personId) ?? new Map<string, Set<number>>();
    const roleFilms = personRoles.get(credit.role) ?? new Set<number>();
    roleFilms.add(credit.filmId);
    personRoles.set(credit.role, roleFilms);
    rolesByPerson.set(credit.personId, personRoles);
    if (credit.role === "director") {
      const entry = directors.get(credit.personId) ?? { name: credit.name, films: new Set<number>() };
      entry.films.add(credit.filmId);
      directors.set(credit.personId, entry);
    }
  }
  const favorite = [...directors.values()].sort((a, b) => b.films.size - a.films.size || a.name.localeCompare(b.name))[0];
  const years = films.map(film => film.year).filter((year): year is number => year !== null && year > 1800);
  const filmsByYear = new Map<number, number>();
  for (const film of films) if (film.year !== null) filmsByYear.set(film.year, film.id);
  const centuryPair = [...filmsByYear].map(([year, filmId]) => [filmId, filmsByYear.get(year + 100)] as const)
    .find(([, laterFilmId]) => laterFilmId !== undefined);
  const directorActorPairs = new Map<string, Set<number>>();
  for (const [filmId, people] of rolesByFilm) {
    const filmDirectors = [...people].filter(([, roles]) => roles.has("director")).map(([id]) => id);
    const filmActors = [...people].filter(([, roles]) => roles.has("actor")).map(([id]) => id);
    for (const directorId of filmDirectors) for (const actorId of filmActors) {
      if (directorId !== actorId && !people.get(directorId)?.has("actor") && !people.get(actorId)?.has("director")) {
        const key = `${directorId}:${actorId}`;
        const pairFilms = directorActorPairs.get(key) ?? new Set<number>();
        pairFilms.add(filmId);
        directorActorPairs.set(key, pairFilms);
      }
    }
  }
  const reversalPair = [...directorActorPairs.keys()].find(pair => {
    const [directorId, actorId] = pair.split(":");
    const forward = directorActorPairs.get(pair)!;
    const backward = directorActorPairs.get(`${actorId}:${directorId}`);
    return backward && [...forward].some(first => [...backward].some(second => first !== second));
  });
  const reversalFilms = reversalPair ? [...directorActorPairs.get(reversalPair)!].flatMap(first =>
    [...directorActorPairs.get(reversalPair.split(":").reverse().join(":"))!]
      .filter(second => first !== second).map(second => [first, second]))[0] ?? [] : [];
  const reunionKeys = new Map<string, number>();
  let reunionFilms: number[] = [];
  let reunionPeople: Array<{ role: string; ids: number[] }> = [];
  for (const [filmId, people] of rolesByFilm) {
    const groups = (["director", "writer", "composer", "cinematographer"] as const).map(role => ({
      role,
      ids: [...people].filter(([, roles]) => roles.has(role)).map(([id]) => id).sort((a, b) => a - b),
    }));
    if (groups.some(group => group.ids.length === 0)) continue;
    const key = JSON.stringify(groups.map(group => group.ids));
    if (reunionKeys.has(key) && !reunionFilms.length) {
      reunionFilms = [reunionKeys.get(key)!, filmId];
      reunionPeople = groups;
    }
    reunionKeys.set(key, filmId);
  }
  const directorYears = new Map<string, number[]>();
  for (const film of films) {
    if (!film.year) continue;
    for (const [personId, roles] of rolesByFilm.get(film.id) ?? []) {
      if (!roles.has("director")) continue;
      const key = `${personId}:${film.year}`;
      directorYears.set(key, [...(directorYears.get(key) ?? []), film.id]);
    }
  }
  const filmById = new Map(films.map(film => [film.id, film]));
  const filmEvidence = (id: number) => {
    const film = filmById.get(id)!;
    return { label: `${film.title} (${film.year})`, filmId: id };
  };
  const uniqueFilms = (ids: number[]) => [...new Set(ids)].map(filmEvidence);
  const peopleById = new Map(credits.map(credit => [credit.personId, credit.name]));
  const oneManMatch = [...rolesByFilm].flatMap(([filmId, people]) => [...people].filter(([, roles]) =>
    ["director", "writer", "actor"].every(role => roles.has(role))).map(([personId]) => ({ filmId, personId })))[0];
  const alterEgoMatch = [...rolesByPerson].flatMap(([personId, roles]) => {
    const acted = roles.get("actor") ?? new Set<number>();
    const directed = roles.get("director") ?? new Set<number>();
    return [...acted].filter(actorFilm => !directed.has(actorFilm))
      .flatMap(actorFilm => [...directed].filter(directorFilm => !acted.has(directorFilm))
      .map(directorFilm => ({ personId, actorFilm, directorFilm })));
  })[0];
  const duplicateTitleFilms = [...titles.values()].find(ids => ids.length >= 2);
  const doubleFeature = [...directorYears].find(([, ids]) => ids.length >= 2);
  const personEvidence = (id: number) => ({ label: peopleById.get(id) ?? "Unknown person" });
  const single = (id: string, title: string, description: string, evidence: Array<{ label: string; filmId?: number }>) =>
    ({ id, title, description, thresholds: [1], progress: Number(evidence.length > 0), evidence });
  const achievedTarget = (progress: number, thresholds: number[]) =>
    [...thresholds].reverse().find(target => progress >= target) ?? thresholds[0];
  const filmsTarget = achievedTarget(films.length, [100, 500, 1500]);
  const countriesTarget = achievedTarget(groups.countries.size, [10, 25, 50]);
  const genresTarget = achievedTarget(groups.genres.size, [5, 12, 18]);
  const decadesTarget = achievedTarget(groups.decades.size, [4, 8, 12]);
  const directorTarget = achievedTarget(favorite?.films.size ?? 0, [3, 8, 12]);
  return [
    { id: "films", title: "Film collection", description: `Watch ${filmsTarget} films`, thresholds: [100, 500, 1500], progress: films.length },
    { id: "countries", title: "World cinema", description: `Watch films from ${countriesTarget} countries`, thresholds: [10, 25, 50], progress: groups.countries.size },
    { id: "genres", title: "Genre explorer", description: `Watch films in ${genresTarget} genres`, thresholds: [5, 12, 18], progress: groups.genres.size },
    { id: "decades", title: "Across decades", description: `Watch films from ${decadesTarget} release decades`, thresholds: [4, 8, 12], progress: groups.decades.size },
    { id: "director", title: "Director's trail", description: `Watch ${directorTarget} films by one director${favorite ? ` · ${favorite.name}` : ""}`,
      thresholds: [3, 8, 12], progress: favorite?.films.size ?? 0 },
    single("century-apart", "A Century Apart", "Watch two films released exactly 100 years apart",
      centuryPair?.[1] !== undefined ? uniqueFilms([centuryPair[0], centuryPair[1]]) : []),
    single("deja-vu", "Déjà Vu", "Watch two different films with the same title", duplicateTitleFilms ? uniqueFilms(duplicateTitleFilms.slice(0, 2)) : []),
    single("silent-era", "Silent Era", "Watch a film released before 1927", uniqueFilms(films.filter(film => film.year !== null && film.year < 1927).slice(0, 1).map(film => film.id))),
    { id: "alphabet-cinema", title: "Alphabet Cinema", description: "Watch films whose titles start with every letter from A to Z",
      thresholds: [26], progress: firstLetters.size, evidence: [...firstLetters].sort().map(([letter, filmId]) => ({ label: letter, filmId })) },
    single("one-man-band", "One-Man Band", "Watch a film with the same director, writer and actor",
      oneManMatch ? [{ label: `Director, writer and actor: ${peopleById.get(oneManMatch.personId)}` }, filmEvidence(oneManMatch.filmId)] : []),
    single("alter-ego", "Alter Ego", "Watch two films with one person only acting in one and only directing in the other",
      alterEgoMatch ? [{ label: `Actor and director: ${peopleById.get(alterEgoMatch.personId)}` },
        ...uniqueFilms([alterEgoMatch.actorFilm, alterEgoMatch.directorFilm])] : []),
    single("role-reversal", "Role Reversal", "Watch two films where the director and actor swap roles",
      reversalPair ? [...reversalPair.split(":").map(id => personEvidence(Number(id))),
        ...uniqueFilms(reversalFilms)] : []),
    single("the-reunion", "The Reunion", "Watch two films with identical director, writer, composer and cinematographer teams",
      [...reunionPeople.map(group => ({ label: `${{
        director: "Directors", writer: "Writers", composer: "Composers", cinematographer: "Cinematographers",
      }[group.role as "director" | "writer" | "composer" | "cinematographer"]}: ${group.ids.map(id => peopleById.get(id)).join(", ")}` })),
      ...uniqueFilms(reunionFilms)]),
    single("double-feature", "Double Feature", "Watch two films by one director released in the same year",
      doubleFeature ? [{ label: `Director: ${peopleById.get(Number(doubleFeature[0].split(":")[0]))}` },
        ...uniqueFilms(doubleFeature[1].slice(0, 2))] : []),
  ];
}
