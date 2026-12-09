/**
 * Tells the server the name Add a Screen put in the link (?client=Kitchen), so the screen is
 * listed by it when it opens the link. Sent once typing pauses, and at once when the field is
 * left, so a code scanned straight after typing already carries a name the server knows. The
 * same name isn't sent twice.
 */
export function screenNameSender(send: (name: string) => unknown, delayMs = 600) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let sent = '';
	const now = (raw: string) => {
		clearTimeout(timer);
		const name = raw.trim();
		if (!name || name === sent) return;
		sent = name;
		send(name);
	};
	return {
		/** The name as typed: sent once typing pauses. */
		typed(raw: string) {
			clearTimeout(timer);
			timer = setTimeout(() => now(raw), delayMs);
		},
		/** The field was left (or Return pressed): sent now. */
		now,
		/** The page is going away: nothing more is sent. */
		stop() {
			clearTimeout(timer);
		}
	};
}
