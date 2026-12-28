const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What says whether two stored ids are the same: an album's or person's ID in any case, but a tag
 * as it's spelled, since Immich (and the frame) tell "Beach" from "beach". */
export const itemKey = (id: string) => (guid.test(id) ? id.toLowerCase() : id);

/** Without repeats, which a hand-written config can have. The first of each stays. */
export function uniqueBy<T>(list: readonly T[], idOf: (item: T) => string): T[] {
	const seen = new Set<string>();
	return list.filter((item) => {
		const key = itemKey(idOf(item));
		return !seen.has(key) && !!seen.add(key);
	});
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Whether a name has what's typed in it, whatever its capitals and accents ("cafe" finds
 * "Café"). */
export const nameHas = (name: string, query: string) => plain(name).includes(plain(query.trim()));
