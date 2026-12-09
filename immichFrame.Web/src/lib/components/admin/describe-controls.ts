/**
 * Pointing a settings row's controls at the row's explanation (aria-describedby), so VoiceOver
 * reads "Favorites, switch, on, 28 photos with a heart" rather than the name alone. The control
 * is the row's own snippet (a switch, a segmented control, a field), so the row links it once
 * it's drawn, and again whenever it's redrawn.
 */

const CONTROLS =
	'button, input, select, textarea, [role=switch], [role=radiogroup], [role=slider], [role=combobox]';

/** An aria-describedby list with `id` in it (once). */
export function withId(list: string | null, id: string): string {
	const ids = (list ?? '').split(/\s+/).filter(Boolean);
	return ids.includes(id) ? ids.join(' ') : [...ids, id].join(' ');
}

/** An aria-describedby list without `id`; null when nothing is left. */
export function withoutId(list: string | null, id: string): string | null {
	const ids = (list ?? '').split(/\s+/).filter((x) => x && x !== id);
	return ids.length ? ids.join(' ') : null;
}

/** The ids given, as one aria-describedby value; undefined when there are none. */
export const describedBy = (...ids: (string | false | null | undefined)[]) =>
	ids.filter(Boolean).join(' ') || undefined;

/** The controls in an area that carry its description: the outermost ones (a radio group, not
 * each radio in it). */
export function describedControls(area: Element): Element[] {
	return [...area.querySelectorAll(CONTROLS)].filter((el) => {
		const outer = el.parentElement?.closest(CONTROLS);
		return !outer || !area.contains(outer);
	});
}

/** Adds `id` to each control's aria-describedby (null: nothing to add). */
export function linkDescription(area: Element, id: string | null) {
	if (!id) return;
	for (const el of describedControls(area)) {
		const now = el.getAttribute('aria-describedby');
		const next = withId(now, id);
		if (next !== now) el.setAttribute('aria-describedby', next);
	}
}

/** Takes `id` out of each control's aria-describedby again. */
export function unlinkDescription(area: Element, id: string | null) {
	if (!id) return;
	for (const el of describedControls(area)) {
		const next = withoutId(el.getAttribute('aria-describedby'), id);
		if (next) el.setAttribute('aria-describedby', next);
		else el.removeAttribute('aria-describedby');
	}
}

/** Svelte action: keeps the controls in `area` described by the element with this id. */
export function describeControls(area: HTMLElement, id: string | null) {
	let current = id;
	const apply = () => linkDescription(area, current);
	// Redrawn controls (and a control's own aria-describedby changing) are linked again.
	const observer = new MutationObserver(apply);
	observer.observe(area, {
		childList: true,
		subtree: true,
		attributes: true,
		attributeFilter: ['aria-describedby']
	});
	apply();
	return {
		update(next: string | null) {
			unlinkDescription(area, current);
			current = next;
			apply();
		},
		destroy: () => observer.disconnect()
	};
}
