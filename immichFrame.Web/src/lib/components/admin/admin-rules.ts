/**
 * Rules the page and the server share (SettingsService has the same lists), so a value one
 * accepts is never refused by the other.
 */

const colourNames = new Set(
	'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent'.split(
		' '
	)
);

/** A colour the frame can paint: #rgb(a) / #rrggbb(aa), rgb()/hsl(), or a CSS colour name. */
export function isColour(value: string): boolean {
	const v = value.trim();
	return (
		/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) ||
		/^(rgb|rgba|hsl|hsla)\([^)]*\)$/i.test(v) ||
		colourNames.has(v.toLowerCase())
	);
}

const languages = new Set(
	'af ar arDZ arEG arMA arSA arTN az be beTarask bg bn bs ca ckb cs cy da de deAT el en enAU enCA enGB enIE enIN enNZ enUS enZA eo es et eu faIR fi fr frCA frCH fy gd gl gu he hi hr ht hu hy id is it itCH ja jaHira ka kk km kn ko lb lt lv mk mn ms mt nb nl nlBE nn oc pl pt ptBR ro ru se sk sl sq sr srLatn sv ta te th tr ug uk uz uzCyrl vi zhCN zhHK zhTW'.split(
		' '
	)
);

/** A language the frame has a locale for ("pt", "pt-BR" or "ptBR", "en"). */
export function isLanguage(value: string): boolean {
	return languages.has(value.replace('-', ''));
}

/**
 * A web address the frame and the server both read the same way: http(s)://, a host made of
 * letters, digits, "-" and "_" in dot-separated labels (or [IPv6]), an optional port, then any
 * path without spaces or backslashes. Written out instead of left to a URL parser, because
 * browsers tidy up what .NET refuses ("http:/x", "https:\\x", "http://imm%69ch").
 */
const webLink =
	/^https?:\/\/([^\s\u0085\uFEFF\\/?#@]+@)?([a-z0-9_-]+(\.[a-z0-9_-]+)*|\[[0-9a-f:.]+\])(:(\d{1,5}))?([/?#][^\s\u0085\uFEFF\\]*)?$/i;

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
	return (name ?? '')
		.normalize('NFKC')
		.replace(/\p{Cf}/gu, '')
		.trim()
		.toLowerCase();
}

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
