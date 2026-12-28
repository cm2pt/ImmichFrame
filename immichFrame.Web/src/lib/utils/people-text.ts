import { differenceInYears, parseISO } from 'date-fns';

/**
 * The people line under a photo. With `ages`, "Anna, 7 · Leo": each person's age when the photo was
 * taken, from their birth date in Immich. Left out without a birth date or a date taken, and under
 * a year (it would read "0").
 */
export function peopleText(
	people: { name: string; birthDate?: string | null }[],
	taken: Date | null,
	ages?: boolean
) {
	if (!ages) return people.map((person) => person.name).join(', ');
	return people
		.map(({ name, birthDate }) => {
			const age = birthDate && taken ? differenceInYears(taken, parseISO(birthDate)) : 0;
			return age >= 1 ? `${name}, ${age}` : name;
		})
		.join(' · ');
}
