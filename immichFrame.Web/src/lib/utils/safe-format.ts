import { format, type FormatOptions } from 'date-fns';

/**
 * date-fns `format`, but a pattern it can't read (one saved before the admin page checked, or
 * written into a config file by hand) falls back to the default pattern instead of throwing and
 * leaving the frame blank.
 */
export function safeFormat(
	date: Date,
	pattern: string | null | undefined,
	fallback: string,
	options?: FormatOptions
): string {
	try {
		return format(date, pattern || fallback, options);
	} catch {
		return format(date, fallback, options);
	}
}

/** The pattern if date-fns can read it, else the fallback. */
export function readablePattern(pattern: string | null | undefined, fallback: string): string {
	if (!pattern) return fallback;
	try {
		format(new Date(), pattern);
		return pattern;
	} catch {
		return fallback;
	}
}
