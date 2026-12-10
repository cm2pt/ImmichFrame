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

const ROW = '[data-setting]';
const outermost = (el: Element, selector: string, area: Element) => {
	const outer = el.parentElement?.closest(selector);
	return !outer || !area.contains(outer);
};

/** The controls in an area that carry its description: the outermost ones (a radio group, not
 * each radio in it), and none of a row nested inside it (Download again after, under Keep images
 * on disk, has its own explanation). */
export function describedControls(area: Element): Element[] {
	const row = area.closest(ROW);
	return [...area.querySelectorAll(CONTROLS)].filter(
		(el) => outermost(el, CONTROLS, area) && el.closest(ROW) === row
	);
}

/** In a group with a single setting (one row, or one control on its own), that setting's
 * controls: the note under such a group is about it (Webhook's "Called each time a screen loads
 * a photo"). None when the group holds more than one. */
export function loneControls(area: Element): Element[] {
	const rows = [...area.querySelectorAll(ROW)].filter((r) => outermost(r, ROW, area));
	const loose = [...area.querySelectorAll(CONTROLS)].filter(
		(el) => outermost(el, CONTROLS, area) && !el.closest(ROW)
	);
	if (rows.length + loose.length !== 1) return [];
	if (loose.length) return loose;
	return rows[0].matches(CONTROLS) ? [rows[0]] : describedControls(rows[0]);
}

type Pick = (area: Element) => Element[];

/** Links the controls `pick` finds in the area now to `id`, and unlinks the ones linked before
 * (`linked`) that it no longer finds. Returns the controls now linked. */
export function relink(area: Element, id: string | null, pick: Pick, linked: Element[]) {
	const now = linkDescription(area, id, pick);
	unlinkDescription(
		area,
		id,
		linked.filter((el) => !now.includes(el))
	);
	return now;
}

/** Adds `id` to each control's aria-describedby (null: nothing to add). */
export function linkDescription(area: Element, id: string | null, pick: Pick = describedControls) {
	if (!id) return [];
	const controls = pick(area);
	for (const el of controls) {
		const now = el.getAttribute('aria-describedby');
		const next = withId(now, id);
		if (next !== now) el.setAttribute('aria-describedby', next);
	}
	return controls;
}

/** Takes `id` out of these controls' aria-describedby again. */
export function unlinkDescription(
	area: Element,
	id: string | null,
	controls: Element[] = describedControls(area)
) {
	if (!id) return;
	for (const el of controls) {
		const now = el.getAttribute('aria-describedby');
		const next = withoutId(now, id);
		if (next === now) continue;
		if (next) el.setAttribute('aria-describedby', next);
		else el.removeAttribute('aria-describedby');
	}
}

/** A Svelte action that keeps the controls `pick` finds in an area described by the element
 * with this id, and lets go of the ones it no longer finds. */
function describer(pick: Pick) {
	return (area: HTMLElement, id: string | null) => {
		let current = id;
		let linked: Element[] = [];
		const apply = () => (linked = relink(area, current, pick, linked));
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
				unlinkDescription(area, current, linked);
				linked = [];
				current = next;
				apply();
			},
			destroy: () => observer.disconnect()
		};
	};
}

/** Svelte action: a row's controls, described by the row's explanation. */
export const describeControls = describer(describedControls);
/** Svelte action: a group's only setting, described by the note under the group. */
export const describeLoneControl = describer(loneControls);
