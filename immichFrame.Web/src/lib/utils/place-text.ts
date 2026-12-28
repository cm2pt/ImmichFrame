/** The place line under a photo: the parts `format` names ("City,State,Country"), as far as Immich knows them. */
export function placeText(
	format: string,
	city?: string | null,
	state?: string | null,
	country?: string | null
) {
	const parts: Record<string, string | null | undefined> = { city, state, country };
	return format
		.split(',')
		.map((part) => parts[part.trim().toLowerCase()])
		.filter(Boolean)
		.join(', ');
}
