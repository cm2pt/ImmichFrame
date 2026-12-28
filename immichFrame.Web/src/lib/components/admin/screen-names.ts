/** What numbering a screen needs: who it is, its name, what it is and when it was first seen. */
export interface ScreenForNumber {
	clientIdentifier?: string | null;
	name?: string | null;
	/** "iPad", "Apple TV": screens are numbered per kind. */
	kind: string;
	/** ISO time it was first seen (or first turned away). */
	firstSeen: string;
}

/**
 * The number after "Unnamed iPad", by client: every screen of a kind is counted in the order it
 * was first seen, named or not, so the numbers never move when one is renamed (or named back).
 * The same screen listed twice (connected and turned away) counts once.
 */
export function unnamedNumbers(screens: ScreenForNumber[]): Record<string, number> {
	const numbers: Record<string, number> = {};
	const counts: Record<string, number> = {};
	const seen = new Set<string>();
	const ordered = screens
		.filter((s) => {
			const id = s.clientIdentifier ?? '';
			if (seen.has(id)) return false;
			seen.add(id);
			return true;
		})
		.sort((a, b) => a.firstSeen.localeCompare(b.firstSeen));
	for (const screen of ordered) {
		counts[screen.kind] = (counts[screen.kind] ?? 0) + 1;
		if (!screen.name?.trim()) numbers[screen.clientIdentifier ?? ''] = counts[screen.kind];
	}
	return numbers;
}

/** In the order of their names, so a row stays where it is while its screen comes and goes. */
export function byName<T>(screens: T[], nameOf: (screen: T) => string): T[] {
	return [...screens].sort((a, b) =>
		nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true })
	);
}
