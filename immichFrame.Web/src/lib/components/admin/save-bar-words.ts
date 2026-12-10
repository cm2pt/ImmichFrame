/** What the save bar, its toasts and the Lock alert say, and how long a toast stays. */

/** Whether a toast shows its Undo button: it offers one, and there is a save to undo. */
export function offersUndo(toast: { undo?: boolean }, undoDepth: number): boolean {
	return !!toast.undo && undoDepth > 0;
}

/** A toast with Undo stays long enough to reach it; a warning, long enough to read. */
export function toastMs(toast: { undo?: boolean; tone?: string }, undoDepth: number): number {
	return offersUndo(toast, undoDepth) ? 10_000 : toast.tone === 'warn' ? 9_000 : 5_000;
}

/** What VoiceOver reads for a toast: its words, and that Undo is there (to find it by name). */
export function toastSpoken(toast: { text: string; undo?: boolean }, undoDepth: number): string {
	return offersUndo(toast, undoDepth) ? `${toast.text}, Undo available` : toast.text;
}

/** The bar while ImmichFrame doesn't answer: the change waits, nothing to fix. */
export function waitingWords(changes: number): { title: string; text: string } {
	const several = changes > 1;
	return {
		title: 'Not saved yet',
		text:
			'ImmichFrame isn’t responding. ' +
			`Your ${several ? 'changes' : 'change'} will be saved when it’s back.`
	};
}

/** Lock while a change can't be saved: the bar's reason, or, while ImmichFrame doesn't answer,
 * just that (it isn't a change that can't be saved, only one that hasn't been yet). */
export function lockWords(
	changes: number,
	waiting: boolean,
	reason: string
): { title: string; message: string } {
	const several = changes > 1;
	if (waiting)
		return {
			title: 'Lock Without Saving?',
			message:
				'ImmichFrame isn’t responding. ' +
				`If you lock now, your ${several ? 'changes' : 'change'} will be lost.`
		};
	return {
		title: several ? 'These changes can’t be saved' : 'Your last change can’t be saved',
		message: `${reason} If you lock now, ${several ? 'they' : 'it'} will be lost.`
	};
}
