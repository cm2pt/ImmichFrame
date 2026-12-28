/**
 * Rules the page and the server share (SettingsService has the same lists), so a value one
 * accepts is never refused by the other.
 */
import { localeKey } from '$lib/utils/frame-locale';

const colourNames = new Set(
	'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent'.split(
		' '
	)
);

/** A colour the frame can paint: #rgb(a) / #rrggbb(aa), a CSS colour function, or a CSS colour name. */
export function isColour(v: string): boolean {
	return (
		/^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(v) ||
		/^([rR][gG][bB][aA]?|[hH][sS][lL][aA]?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)$/.test(v) ||
		(/^[A-Za-z]+$/.test(v) && colourNames.has(v.toLowerCase()))
	);
}

const languages = new Set(
	'af ar arDZ arEG arMA arSA arTN az be beTarask bg bn bs ca ckb cs cy da de deAT el en enAU enCA enGB enIE enIN enNZ enUS enZA eo es et eu faIR fi fr frCA frCH fy gd gl gu he hi hr ht hu hy id is it itCH ja jaHira ka kk km kn ko lb lt lv mk mn ms mt nb nl nlBE nn oc pl pt ptBR ro ru se sk sl sq sr srLatn sv ta te th tr ug uk uz uzCyrl vi zhCN zhHK zhTW'.split(
		' '
	)
);

// What OpenWeatherMap calls languages date-fns names differently (Czech is its "cz"): the weather
// follows them, and the frame's dates stay in English.
const weatherLanguages = new Set(['al', 'cz', 'kr', 'la', 'no', 'sp', 'ua']);

/** A language the frame has: "pt", "ptBR", "pt-BR" or OpenWeatherMap's "pt_br" (one separator,
 * after the language), or one only the weather has. */
export const isLanguage = (value: string) =>
	languages.has(value) ||
	weatherLanguages.has(value) ||
	(/^[a-z]{2,3}[-_][A-Za-z]{2,}$/.test(value) && languages.has(localeKey(value)));

/** A CSS font size, which is what the frame hands it to: "17px", "1.5vw", "large", "calc(…)". */
export const isTextSize = (value: string) =>
	/^[\0-\x7f]*$/.test(value) &&
	/^(([0-9]+(\.[0-9]+)?|\.[0-9]+)(px|rem|em|%|pt|pc|in|cm|mm|q|ex|ch|[sld]?v[wh]|[sld]?vmin|[sld]?vmax)|(xx-|x-)?(small|large)|xxx-large|medium|smaller|larger|(calc|clamp|min|max)\([^;{}]+\))$/i.test(
		value
	);

// The size a browser gives each word.
const sizeWords: Record<string, number> = {
	'xx-small': 9,
	'x-small': 10,
	small: 13,
	large: 18,
	'x-large': 24,
	'xx-large': 32,
	'xxx-large': 48
};

/** What a text size comes to in pixels on a screen of this size, for the preview: 16, the usual
 * size, for one it can't work out (calc(…), "larger", inches). */
export function textSizePx(size: string | null | undefined, width: number, height: number): number {
	const units: Record<string, number> = {
		px: 1,
		rem: 16,
		em: 16,
		'%': 0.16,
		pt: 4 / 3,
		vw: width / 100,
		vh: height / 100,
		vmin: Math.min(width, height) / 100,
		vmax: Math.max(width, height) / 100
	};
	const typed = (size ?? '').toLowerCase();
	const m = /^([0-9]*\.?[0-9]+)[sld]?([a-z%]+)$/.exec(typed);
	return (m ? Number(m[1]) * units[m[2]] : sizeWords[typed]) || 16;
}

/**
 * A web address the frame and the server both read the same way: http(s)://, a host made of
 * letters, digits, "-" and "_" in dot-separated labels (or [IPv6]), an optional port, then any
 * path without spaces or backslashes. Written out instead of left to a URL parser, because
 * browsers tidy up what .NET refuses ("http:/x", "https:\\x", "http://imm%69ch").
 */
const webLink =
	/^[Hh][Tt][Tt][Pp][Ss]?:\/\/([^\s\u0085\uFEFF\\/?#@]+@)?([A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*|\[[0-9A-Fa-f:.]+\])(:([0-9]{1,5}))?([/?#][^\s\u0085\uFEFF\\]*)?$/;

export function isWebLink(value: string): boolean {
	const m = webLink.exec(value);
	if (!m || (m[5] !== undefined && Number(m[5]) > 65535)) return false;
	if (!m[2].startsWith('[')) return true;
	// A bracketed host must be a real IPv6 address ("[1]" and "[::::]" aren't), as .NET checks.
	try {
		new URL(value);
		return true;
	} catch {
		return false;
	}
}

/**
 * How two account names are compared (SettingsService.NameKey does the same): Unicode-normalised
 * (NFKC), invisible characters such as zero-width spaces dropped, trimmed, case ignored.
 */
export function nameKey(name: string | null | undefined): string {
	return cleanName((name ?? '').normalize('NFKC')).toLowerCase();
}

/**
 * Characters that never show and change nothing a person sees: zero-width space, word joiner and
 * other invisible operators, soft hyphen, BOM, bidirectional controls, the language tag. Not the
 * zero-width joiner and non-joiner (they hold emoji like 👩‍👧 together and shape Persian), nor
 * the tag characters subdivision flags (🏴󠁧󠁢󠁳󠁣󠁴󠁿) are made of. SettingsService.Invisible is the same list.
 */
const invisible =
	/[\u00AD\u061C\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]|\u{E0001}/gu;

/**
 * Initials of a name ("Alex Smith" → "AS"; "2" stays "2"). Words that start with an emoji or a
 * symbol are skipped ("👵🏼 Grandma's Photos" → "GP"), and a letter is taken whole, never half of
 * a surrogate pair.
 */
export function initialsOf(name: string): string {
	return name
		.split(/\s+/)
		.filter((part) => /^[\p{L}\p{N}]/u.test(part))
		.slice(0, 2)
		.map((part) => (Array.from(part)[0] ?? '').toUpperCase())
		.join('');
}

/**
 * A date the server reads (System.Text.Json's ISO 8601): "2024-05-01", optionally with a time
 * ("T08:30", seconds, a fraction) and "Z" or a "+hh:mm" offset. The day must exist: browsers roll
 * "2024-02-30" over to 1 March (Chromium) or refuse it (WebKit), and the server refuses it.
 */
export function isIsoDate(value: string): boolean {
	const m =
		/^([0-9]{4})-([0-9]{2})-([0-9]{2})(T([0-9]{2}):([0-9]{2})(:([0-9]{2})(\.[0-9]{1,16})?)?(Z|[+-][0-9]{2}:[0-9]{2})?)?$/.exec(
			value
		);
	if (!m) return false;
	const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
	if (y < 1) return false;
	// setUTCFullYear, not Date.UTC: Date.UTC reads years 0–99 as 1900–1999.
	const day = new Date(0);
	day.setUTCFullYear(y, mo - 1, d);
	if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d)
		return false;
	// Offsets go up to ±14:00, as .NET allows.
	const offset = m[10] && m[10] !== 'Z' ? m[10].slice(1).split(':').map(Number) : [0, 0];
	const [h, mi, sec] = [Number(m[5] ?? 0), Number(m[6] ?? 0), Number(m[8] ?? 0)];
	if (h > 23 || mi > 59 || sec > 59 || offset[1] > 59 || offset[0] * 60 + offset[1] > 14 * 60)
		return false;
	// The moment in UTC must stay within years 1–9999 (.NET's DateTime): "9999-12-31T23:59-14:00"
	// is already year 10000 there.
	const sign = m[10]?.startsWith('-') ? -1 : 1;
	day.setUTCHours(h, mi - sign * (offset[0] * 60 + offset[1]), sec);
	const min = new Date(0);
	min.setUTCFullYear(1, 0, 1);
	min.setUTCHours(0, 0, 0, 0);
	const max = new Date(0);
	max.setUTCFullYear(9999, 11, 31);
	max.setUTCHours(23, 59, 59, 999);
	return day.getTime() >= min.getTime() && day.getTime() <= max.getTime();
}

/** A name as it's shown and saved: invisible characters dropped, trimmed (the server does the same). */
export const cleanName = (name: string | null | undefined) =>
	(name ?? '').replace(invisible, '').trim();

/**
 * A server address as the server compares it for a saved key (SettingsService.ServerKey):
 * scheme, host and port as a request would use them (case and a default port ignored) and the
 * path without a trailing slash. Anything that isn't a full web address is compared as typed.
 */
export function serverKey(url: string | null | undefined): string {
	const text = (url ?? '').trim();
	let u: URL;
	try {
		u = new URL(text);
	} catch {
		return text;
	}
	const port = u.port || ({ 'http:': '80', 'https:': '443' } as Record<string, string>)[u.protocol];
	const user = u.username ? `${u.username}${u.password ? `:${u.password}` : ''}` : '';
	return `${u.protocol}//${user}@${u.hostname}:${port ?? ''}${u.pathname.replace(/\/+$/, '')}${u.search}`;
}

type KeyFields = {
	name?: string | null;
	immichServerUrl?: string | null;
	apiKey?: string | null;
	apiKeyFile?: string | null;
};
/**
 * Going back from a key file to "Use an API key": the key saved for this account and address,
 * when there is one and the page no longer has it (a key file typed, refused or not), so the row
 * can say Saved truthfully. Null when there's nothing to put back: no saved key, a key for another
 * address (entered again), or a saved copy that isn't plainly this account (another name), since
 * putting another account's key here would be saved without a word.
 */
export function savedKeyBack(account: KeyFields, saved: KeyFields | null | undefined) {
	if (!saved?.apiKey || serverKey(saved.immichServerUrl) !== serverKey(account.immichServerUrl))
		return null;
	if (nameKey(saved.name) !== nameKey(account.name)) return null;
	if (account.apiKey === saved.apiKey && !account.apiKeyFile) return null;
	return { apiKey: saved.apiKey, apiKeyFile: saved.apiKeyFile ?? null };
}

/**
 * Which account in `from` each account in `to` is (its index there, or -1 for a new one), so a
 * removal or a reorder isn't read as every later account changing: the same settings first, then
 * the same name, then (when nothing was added or removed) the place.
 */
export function pairAccounts<T extends { name?: string | null }>(from: T[], to: T[]): number[] {
	const pair = to.map(() => -1);
	const used = new Set<number>();
	const take = (match: (a: T, b: T) => boolean) =>
		to.forEach((b, i) => {
			if (pair[i] >= 0) return;
			const j = from.findIndex((a, k) => !used.has(k) && match(a, b));
			if (j >= 0) {
				pair[i] = j;
				used.add(j);
			}
		});
	const id = (a: T) => JSON.stringify(a);
	take((a, b) => id(a) === id(b));
	take((a, b) => !!nameKey(a.name) && nameKey(a.name) === nameKey(b.name));
	if (from.length === to.length) take(() => true);
	return pair;
}

/** The longest name of an account or a screen (the server cuts there too). */
export const MAX_NAME = 40;

/** What's said under a field that takes no more characters; empty while it does. */
export function fullNote(value: string, max: number | undefined): string {
	return max && value.length >= max ? `That’s the longest it can be: ${max} characters.` : '';
}
