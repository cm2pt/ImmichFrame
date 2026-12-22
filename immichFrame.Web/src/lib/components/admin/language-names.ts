import * as locales from 'date-fns/locale';
import { localeKey } from '$lib/utils/frame-locale';

/**
 * The languages the frame offers: the date-fns locales, written as .NET reads them ("pt",
 * "pt-BR"). date-fns has no plain "en" (only enUS, enGB…), so English comes first by hand.
 */
export function languageCodes(): string[] {
	return [
		'en',
		...Object.keys(locales)
			.filter((key) => /^[a-z]{2,3}([A-Z]{2})?$/.test(key) && key !== 'enUS')
			.map(toTag)
	];
}

/** A language setting as a language tag: "ptBR" or "pt_br" → "pt-BR", "srLatn" → "sr-Latn". */
export function toTag(code: string): string {
	return localeKey(code)
		.replace(/^([a-z]{2,3})([A-Z]{2})$/, '$1-$2')
		.replace(/^([a-z]{2,3})([A-Z][a-z]+)$/, '$1-$2');
}

/** Whether two spellings name the same language ("ptBR", "pt-BR" and "pt_br"). */
export const sameLanguage = (a: string, b: string) => localeKey(a) === localeKey(b);

// One style for every name: "English (United Kingdom)", "Arabic (Egypt)", as Settings shows them.
const english = new Intl.DisplayNames(['en'], { type: 'language', languageDisplay: 'standard' });
const byHand: Record<string, string> = {
	se: 'Northern Sami',
	// OpenWeatherMap's own codes: some are another language's in the standard.
	al: 'Albanian',
	cz: 'Czech',
	kr: 'Korean',
	la: 'Latvian',
	sp: 'Spanish',
	ua: 'Ukrainian',
	'be-Tarask': 'Belarusian (Taraškievica)',
	'ja-Hira': 'Japanese (Hiragana)'
};

/** The English name of a language setting, in any spelling ("ptBR", "pt-BR"). */
export function languageName(code: string): string {
	const tag = toTag(code);
	if (byHand[tag]) return byHand[tag];
	try {
		const name = english.of(tag);
		if (name && name !== tag) return name;
	} catch {
		// a code this browser doesn't know
	}
	return code;
}

/** The language's own name for itself ("Deutsch"), for search; empty when unknown. */
export function nativeLanguageName(code: string): string {
	const tag = toTag(code);
	try {
		const name = new Intl.DisplayNames([tag], { type: 'language' }).of(tag);
		return name && name !== tag ? name : '';
	} catch {
		return '';
	}
}
