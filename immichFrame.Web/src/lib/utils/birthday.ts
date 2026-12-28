import { parseISO } from 'date-fns';

/** Whether `today` is the birthday of someone born on `birthDate`, a day without a time ("1990-08-25"). */
export function isBirthday(birthDate: string | null | undefined, today: Date): boolean {
	const born = parseISO(birthDate ?? '');
	return born.getDate() === today.getDate() && born.getMonth() === today.getMonth();
}
