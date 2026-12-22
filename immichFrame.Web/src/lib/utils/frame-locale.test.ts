import { describe, expect, it } from 'vitest';
import { enUS, ptBR, pt, zhTW } from 'date-fns/locale';
import { frameLocale } from './frame-locale';

describe('frameLocale', () => {
	// REGRESSION: regional languages ("pt-BR", "zh-TW") couldn't be picked; the frame must read
	// them as written by the page and as older files write them ("ptBR").
	it.each([
		['pt', pt],
		['pt-BR', ptBR],
		['ptBR', ptBR],
		['zh-TW', zhTW],
		['zh_tw', zhTW],
		['pt_br', ptBR],
		['en', enUS],
		['xx', enUS],
		[null, enUS]
	])('%s', (language, locale) => {
		expect(frameLocale(language)).toBe(locale);
	});
});
