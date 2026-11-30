import * as locales from 'date-fns/locale';
import type { Locale } from 'date-fns';

/** The date-fns locale for the language setting: "pt", "pt-BR" or "ptBR"; English otherwise. */
export function frameLocale(language: string | null | undefined): Locale {
	const key = (language ?? '').replace('-', '') as keyof typeof locales;
	return (locales[key] as Locale | undefined) ?? locales.enUS;
}
