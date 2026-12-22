import * as locales from 'date-fns/locale';
import type { Locale } from 'date-fns';

/** A language setting as date-fns names it: "pt-BR", "pt_br" and "ptBR" are all "ptBR". */
export const localeKey = (language: string) =>
	language.replace(/^([a-z]{2,3})[-_]([A-Za-z]{2,})$/, (_, lang: string, region: string) =>
		region.length === 2
			? lang + region.toUpperCase()
			: lang + region[0].toUpperCase() + region.slice(1).toLowerCase()
	);

/** The date-fns locale for the language setting: "pt", "pt-BR", "ptBR" or "pt_br"; English otherwise. */
export function frameLocale(language: string | null | undefined): Locale {
	const key = localeKey(language ?? '') as keyof typeof locales;
	return (locales[key] as Locale | undefined) ?? locales.enUS;
}
