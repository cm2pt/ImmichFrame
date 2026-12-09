import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveFocusReturn } from './modal-focus';

// Stand-ins for elements: all resolveFocusReturn reads is isConnected.
const el = (connected = true) => ({ isConnected: connected }) as unknown as HTMLElement;

describe('resolveFocusReturn', () => {
	afterEach(() => vi.unstubAllGlobals());

	// REGRESSION: Turn Off Weather… removes its own button, so focus had nowhere to go when the
	// alert closed; the page polled for the end of the alert's fade to focus Set Up… itself.
	it('asks a function when the modal closes, for what took the opener’s place', () => {
		const setUp = el();
		let opener: HTMLElement | null = el();
		const returnTo = () => opener ?? setUp;
		opener = null; // the alert's action removed it
		expect(resolveFocusReturn(returnTo, null)).toBe(setUp);
	});

	it('looks an id up when the modal closes', () => {
		const target = el();
		vi.stubGlobal('document', { getElementById: (id: string) => (id === 'x' ? target : null) });
		expect(resolveFocusReturn('x', null)).toBe(target);
		expect(resolveFocusReturn('gone', el())).toBeNull();
	});

	it('falls back to what opened the modal, and never to an element no longer in the page', () => {
		const opener = el();
		expect(resolveFocusReturn(undefined, opener)).toBe(opener);
		expect(resolveFocusReturn(() => el(false), opener)).toBeNull();
		expect(resolveFocusReturn(undefined, el(false))).toBeNull();
	});
});
