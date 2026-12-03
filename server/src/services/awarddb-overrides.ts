// AwardDB's Cannes record uses LETJAT ZURAVLI and has no external identifiers.
// The TMDB ID was checked against the 1958 Palme d'or record (AwardDB w-3qb).
export const awardDbWorkOverrides: Readonly<Record<number, string>> = {
  38360: "w-3qb", // The Cranes Are Flying (1957)
  670: "w-4hc", // Oldboy (2003), listed as Old Boy with verified TMDB ID
};

// AwardDB's Cannes records use transliterated names and do not have verified TMDB person IDs.
export const awardDbPersonOverrides: Readonly<Record<number, string>> = {
  8452: "p-gx", // Andrei Tarkovsky / Andreï Tarkovski
  108764: "p-37k", // Mikhail Kalatozov / Mikhaïl Kalatozov
  68519: "p-r", // Andrei Zvyagintsev / Andrey Zvyagintsev; verified TMDB ID
};

// AwardDB keeps this Cannes-era credit under a second, unlinked person identity.
export const awardDbPersonAliases: Readonly<Record<number, readonly string[]>> = {
  58728: ["p-gt"], // Andrei Konchalovsky / Andrei Mikhalkov-Kontchalovski
};
