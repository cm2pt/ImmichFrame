/**
 * A very small stand-in for the DOM, for testing helpers that look elements up and move focus
 * without a browser. Selectors: comma lists of a tag name, classes (.a) and attribute tests ([a], [a=b], [a="b"]);
 * anything else (pseudo-classes, combinators, a comma inside quotes) throws, so a test can't pass
 * on a selector it only half understood.
 */
export class FakeElement {
	tagName: string;
	id = '';
	textContent = '';
	attributes: Record<string, string> = {};
	children: FakeElement[] = [];
	parent: FakeElement | null = null;
	/** False for an element not on screen (display: none). */
	visible = true;
	isConnected = true;
	doc: FakeDocument | null = null;

	constructor(tag: string, attrs: Record<string, string> = {}, children: FakeElement[] = []) {
		this.tagName = tag.toUpperCase();
		for (const [k, v] of Object.entries(attrs)) {
			if (k === 'id') this.id = v;
			else if (k === 'text') this.textContent = v;
			else this.attributes[k] = v;
		}
		for (const c of children) this.append(c);
	}
	get parentElement() {
		return this.parent;
	}
	contains(other: FakeElement | null): boolean {
		for (let el = other; el; el = el.parent) if (el === this) return true;
		return false;
	}
	append(child: FakeElement) {
		child.parent = this;
		this.children.push(child);
		return child;
	}
	getAttribute(name: string) {
		if (name === 'id') return this.id || null;
		return name in this.attributes ? this.attributes[name] : null;
	}
	hasAttribute(name: string) {
		return this.getAttribute(name) !== null;
	}
	setAttribute(name: string, value: string) {
		if (name === 'id') this.id = value;
		else this.attributes[name] = value;
	}
	removeAttribute(name: string) {
		delete this.attributes[name];
	}
	getClientRects() {
		for (let el: FakeElement | null = this.parent; el; el = el.parent) if (!el.visible) return [];
		return this.visible ? [{}] : [];
	}
	matches(selector: string) {
		if (/["'][^"']*,[^"']*["']/.test(selector))
			throw new Error(`FakeElement can't match a comma inside quotes: ${selector}`);
		return selector.split(',').some((part) => matchOne(this, part.trim()));
	}
	closest(selector: string): FakeElement | null {
		return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null);
	}
	*descendants(): Generator<FakeElement> {
		for (const c of this.children) {
			yield c;
			yield* c.descendants();
		}
	}
	querySelectorAll(selector: string) {
		return [...this.descendants()].filter((el) => el.matches(selector));
	}
	querySelector(selector: string) {
		return this.querySelectorAll(selector)[0] ?? null;
	}
	/** As a browser does: only a control (or an element with a tabindex) that is on screen, not
	 * disabled and not inside something inert takes focus; anything else ignores the call. */
	focus() {
		const control =
			['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(this.tagName) ||
			(this.tagName === 'A' && this.hasAttribute('href')) ||
			this.hasAttribute('tabindex');
		if (!control || this.hasAttribute('disabled') || this.closest('[inert]')) return;
		if (!this.getClientRects().length || !this.isConnected) return;
		if (this.doc) this.doc.activeElement = this;
	}
}

function matchOne(el: FakeElement, part: string) {
	const m = /^([a-z][a-z0-9]*)?((?:\.[\w-]+)*)((?:\[[^\]]+\])*)$/i.exec(part);
	if (!m || (!m[1] && !m[2] && !m[3]))
		throw new Error(`FakeElement can't match the selector: ${part}`);
	if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
	const classes = (el.getAttribute('class') ?? '').split(/\s+/);
	if (
		m[2] &&
		!m[2]
			.slice(1)
			.split('.')
			.every((c) => classes.includes(c))
	)
		return false;
	for (const test of m[3].match(/\[[^\]]+\]/g) ?? []) {
		const [, name, value] = /^\[([\w-]+)(?:=["']?(.*?)["']?)?\]$/.exec(test) ?? [];
		const actual = el.getAttribute(name);
		if (actual === null || (value !== undefined && actual !== value.replace(/\\(.)/g, '$1')))
			return false;
	}
	return true;
}

export class FakeDocument {
	body: FakeElement;
	activeElement: FakeElement | null;
	constructor(...children: FakeElement[]) {
		this.body = new FakeElement('body', {}, children);
		this.activeElement = this.body;
		for (const el of [this.body, ...this.body.descendants()]) el.doc = this;
	}
	add(el: FakeElement, parent: FakeElement = this.body) {
		parent.append(el);
		for (const e of [el, ...el.descendants()]) e.doc = this;
		return el;
	}
	getElementById(id: string) {
		return [...this.body.descendants()].find((el) => el.id === id && el.isConnected) ?? null;
	}
	querySelectorAll(selector: string) {
		return this.body.querySelectorAll(selector);
	}
	/** Takes an element out of the page, as a re-render does. */
	remove(el: FakeElement) {
		if (el.parent) el.parent.children = el.parent.children.filter((c) => c !== el);
		for (const e of [el, ...el.descendants()]) e.isConnected = false;
	}
}

/** The stand-ins, typed as what the helpers under test take. */
export const asDocument = <T>(doc: FakeDocument) => doc as unknown as T;
export const asElement = (el: FakeElement | null) => el as unknown as HTMLElement;
