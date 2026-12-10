import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fitAboveInfo, INFO_GAP } from './preview-fit';

// The project has no DOM in its tests: small stand-ins for the elements and observers the action
// uses (positions in stage pixels, as offsetTop/offsetHeight give them).
interface Box {
	offsetTop: number;
	offsetHeight: number;
	style: { visibility: string };
	children: Box[];
	parentElement: Box | null;
	info?: Box | null;
	querySelector: (selector: string) => Box | null;
}
const box = (offsetTop: number, offsetHeight: number, children: Box[] = []): Box => {
	const b: Box = {
		offsetTop,
		offsetHeight,
		style: { visibility: '' },
		children,
		parentElement: null,
		info: null,
		querySelector: (selector) => (selector === '[data-preview-info]' ? (b.info ?? null) : null)
	};
	for (const c of children) c.parentElement = b;
	return b;
};

class FakeObserver {
	static all: FakeObserver[] = [];
	watching = new Set<unknown>();
	options: unknown[] = [];
	disconnected = false;
	constructor(public callback: () => void) {
		FakeObserver.all.push(this);
	}
	observe(target: unknown, options?: unknown) {
		this.watching.add(target);
		this.options.push(options);
	}
	unobserve(target: unknown) {
		this.watching.delete(target);
	}
	disconnect() {
		this.disconnected = true;
		this.watching.clear();
	}
}
class FakeResize extends FakeObserver {}
class FakeMutation extends FakeObserver {}
const saved = { ro: globalThis.ResizeObserver, mo: globalThis.MutationObserver };
beforeEach(() => {
	FakeObserver.all = [];
	globalThis.ResizeObserver = FakeResize as unknown as typeof ResizeObserver;
	globalThis.MutationObserver = FakeMutation as unknown as typeof MutationObserver;
});
afterEach(() => {
	globalThis.ResizeObserver = saved.ro;
	globalThis.MutationObserver = saved.mo;
});
const observers = () => ({
	resize: FakeObserver.all.find((o) => o instanceof FakeResize)!,
	mutation: FakeObserver.all.find((o) => o instanceof FakeMutation)!
});

// A 1080-high stage with three 200-high cards from 20 down: they end at 220, 420 and 620.
const setUp = (info: Box | null) => {
	const cards = [box(0, 200), box(200, 200), box(400, 200)];
	const holder = box(20, 600, cards);
	const stage = box(0, 1080, [holder]);
	stage.info = info;
	const action = fitAboveInfo(holder as unknown as HTMLElement);
	const drawn = () => cards.map((c) => c.style.visibility !== 'hidden');
	return { cards, holder, stage, action, drawn };
};

describe('fitAboveInfo', () => {
	// REGRESSION: on an iPhone the third card covered the photo's date and caption.
	it('draws the cards that end above the photo’s date and caption, and hides the rest', () => {
		const { drawn } = setUp(box(620 + INFO_GAP - 1, 300));
		expect(drawn()).toEqual([true, true, false]);
	});

	it('draws a card that ends exactly the gap above the date and caption', () => {
		const { drawn } = setUp(box(620 + INFO_GAP, 300));
		expect(drawn()).toEqual([true, true, true]);
	});

	it('draws every card that fits on the stage when there’s no date or caption', () => {
		const { drawn } = setUp(null);
		expect(drawn()).toEqual([true, true, true]);
	});

	it('watches the cards, the stage, and the date and caption coming and going', () => {
		const { holder, stage } = setUp(null);
		const { resize, mutation } = observers();
		expect(resize.watching).toEqual(new Set([holder, stage]));
		expect(mutation.watching).toEqual(new Set([stage]));
		expect(mutation.options).toEqual([{ childList: true }]);
	});

	it('measures again when the date and caption appear', () => {
		const { stage, drawn } = setUp(null);
		const info = box(300, 700);
		stage.info = info;
		observers().mutation.callback();
		expect(drawn()).toEqual([true, false, false]);
		expect(observers().resize.watching.has(info)).toBe(true);
	});

	it('measures again when the date and caption change, or are replaced', () => {
		const first = box(700, 300);
		const { stage, drawn } = setUp(first);
		expect(drawn()).toEqual([true, true, true]);
		first.offsetTop = 500;
		observers().resize.callback();
		expect(drawn()).toEqual([true, true, false]);
		const second = box(250, 750);
		stage.info = second;
		observers().mutation.callback();
		expect(drawn()).toEqual([true, false, false]);
		expect(observers().resize.watching.has(first)).toBe(false);
		expect(observers().resize.watching.has(second)).toBe(true);
	});

	it('stops watching when the cards go away', () => {
		const { action } = setUp(box(700, 300));
		action.destroy();
		const { resize, mutation } = observers();
		expect(resize.disconnected).toBe(true);
		expect(mutation.disconnected).toBe(true);
	});
});
