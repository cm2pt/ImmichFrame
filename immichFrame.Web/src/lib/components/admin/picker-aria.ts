/** What the picker's search field tells VoiceOver, and which result shows the highlight. */
export interface ComboboxState {
	/** aria-expanded: the results list is open only while it lists something. */
	expanded: boolean;
	/** aria-activedescendant: the highlighted option's id, or none. */
	activeDescendant: string | undefined;
	/** The result drawn highlighted, or -1. */
	highlighted: number;
}

/**
 * The search field's combobox state. On a phone nothing is highlighted (or named active) until
 * a hardware keyboard's arrow shows it (`keyed`): touch has no highlight, and Return must never
 * pick a result nobody saw. A result that can't be picked is never the active one.
 */
export function comboboxState(o: {
	uid: string;
	count: number;
	active: number;
	activePickable: boolean;
	phone: boolean;
	keyed: boolean;
}): ComboboxState {
	const shows = (!o.phone || o.keyed) && o.active >= 0 && o.active < o.count && o.activePickable;
	return {
		expanded: o.count > 0,
		activeDescendant: shows ? `${o.uid}-option-${o.active}` : undefined,
		highlighted: shows ? o.active : -1
	};
}
