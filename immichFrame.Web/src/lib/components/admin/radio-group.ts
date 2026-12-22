/**
 * A native radio group's keyboard behaviour for a role="radiogroup" of buttons: one Tab stop
 * (the chosen option, or the first), and the arrow keys, Home and End move to and choose the
 * next option. Used by groups that aren't the Segmented control (layout tiles, colour swatches).
 */
export function radioGroup(node: HTMLElement) {
	const radios = () =>
		[...node.querySelectorAll<HTMLElement>('[role=radio]')].filter(
			(r) => r.getClientRects().length > 0 && !r.hasAttribute('disabled')
		);
	const sync = () => {
		const all = radios();
		const chosen = all.find((r) => r.getAttribute('aria-checked') === 'true') ?? all[0];
		for (const r of all) r.tabIndex = r === chosen ? 0 : -1;
	};
	const onKey = (e: KeyboardEvent) => {
		const all = radios();
		const at = all.indexOf(document.activeElement as HTMLElement);
		if (at < 0) return;
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
		const next =
			e.key === 'Home'
				? 0
				: e.key === 'End'
					? all.length - 1
					: step === undefined
						? null
						: (at + step + all.length) % all.length;
		if (next === null) return;
		e.preventDefault();
		// A colour well is an option too, but choosing it opens a picker: arrows only move to it
		// (Space opens it), as macOS does.
		if (all[next].tagName !== 'INPUT') all[next].click();
		all[next].focus();
	};
	sync();
	const observer = new MutationObserver(sync);
	observer.observe(node, {
		attributes: true,
		subtree: true,
		attributeFilter: ['aria-checked'],
		childList: true
	});
	node.addEventListener('keydown', onKey);
	return {
		destroy() {
			observer.disconnect();
			node.removeEventListener('keydown', onKey);
		}
	};
}
