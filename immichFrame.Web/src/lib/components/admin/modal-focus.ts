/**
 * What every modal (sheet, alert, the larger preview) does with focus, as a native one would:
 * the page behind becomes inert, so neither Tab nor VoiceOver can reach it; Tab cycles inside
 * the modal; and when it closes, focus goes back to whatever opened it.
 *
 * Modals can stack (an alert over a sheet), so the page stays inert until the last one closes.
 */
let open = 0;

// Safari doesn't focus a button when it's clicked, so "what had focus" is often <body>: the
// control last pressed is remembered as the one to return to instead.
let lastPressed: HTMLElement | null = null;
if (typeof document !== 'undefined') {
	document.addEventListener(
		'pointerdown',
		(e) => {
			lastPressed =
				(e.target as HTMLElement | null)?.closest<HTMLElement>(
					'button, a, [tabindex], [role=radio], [role=switch]'
				) ?? null;
		},
		true
	);
}

const focusable =
	'button:not([disabled]), [href], input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Where focus goes when a modal closes: an element, its id, or a function asked at that moment
 * (for a modal whose action removes its opener, e.g. Turn Off Weather…, so the function can name
 * what took the opener's place). Nothing, or nothing found, means whatever opened the modal.
 */
export type FocusReturn = HTMLElement | string | (() => HTMLElement | null | undefined) | null;

/** The element a FocusReturn names right now, if it's still in the page. */
export function resolveFocusReturn(
	returnTo: FocusReturn | undefined,
	fallback: HTMLElement | null
): HTMLElement | null {
	const el =
		typeof returnTo === 'function'
			? returnTo()
			: typeof returnTo === 'string'
				? document.getElementById(returnTo)
				: (returnTo ?? fallback);
	return el?.isConnected ? el : null;
}

/** Returns the clean-up to run when the modal closes. */
export function holdFocus(container: HTMLElement, returnTo?: FocusReturn): () => void {
	const focused = document.activeElement as HTMLElement | null;
	const active = focused && focused !== document.body ? focused : lastPressed;
	const shell = document.querySelector<HTMLElement>('.if-shell');
	open++;
	shell?.setAttribute('inert', '');

	const onKey = (e: KeyboardEvent) => {
		if (e.key !== 'Tab') return;
		// Only the topmost modal handles Tab (the last one added to <body>).
		const modals = [...document.querySelectorAll<HTMLElement>('[data-if-modal]')];
		if (modals.at(-1) !== container) return;
		const items = [...container.querySelectorAll<HTMLElement>(focusable)].filter(
			(el) => el.getClientRects().length > 0
		);
		if (!items.length) return;
		const i = items.indexOf(document.activeElement as HTMLElement);
		const next = e.shiftKey
			? i <= 0
				? items.at(-1)
				: items[i - 1]
			: i === -1 || i === items.length - 1
				? items[0]
				: items[i + 1];
		e.preventDefault();
		next?.focus();
	};
	container.setAttribute('data-if-modal', '');
	window.addEventListener('keydown', onKey);

	return () => {
		window.removeEventListener('keydown', onKey);
		container.removeAttribute('data-if-modal');
		open = Math.max(0, open - 1);
		if (open === 0) shell?.removeAttribute('inert');
		// After the page is interactive again, or focus can't land there.
		// An id (or function) is looked up now: the opener may have been re-rendered, or replaced,
		// while the modal was open.
		requestAnimationFrame(() => {
			resolveFocusReturn(returnTo, active)?.focus({ preventScroll: true });
		});
	};
}
