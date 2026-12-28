// How many photos the server gives at a time.
const BATCH = 25;
const ASK_AGAIN_MS = 10 * 60_000;
const FRESH_MS = 30_000;
const MOST_PUSHED_OUT = 4 * BATCH;

/** The photos this screen was given and hasn't shown yet, in order. */
export class PhotoQueue<T> {
	waiting: T[] = [];
	private asking: Promise<boolean> | undefined;
	private askedInVain = -Infinity;
	// Those a try still waits for: at their turn, and to ask the server about them once more.
	private readonly awaited = new Set<T>();
	private readonly askedAbout = new Set<T>();
	// Those that kept the screen waiting: the others go first, until one was shown or none can be.
	private readonly late = new Set<T>();
	// When a good answer came after its try was given up: taken at the next one, since asking again
	// would take as long again. Later it no longer shows that the server gives photos.
	private readonly came = new Map<T, number>();
	// How often the server said no about one since a try last got through all of them. The next try goes
	// on with the others: one that began again with a long row of broken ones would never get past them.
	private refused = new Map<T, number>();
	// Those that newer ones pushed out while none could be loaded.
	private readonly pushedOut: T[] = [];

	/** `deal` gets the next photos from the server (null: it can't give any); `loads` says whether
	 * one can be shown, asking the server even about one it has already when `askNow` is set. */
	constructor(
		private readonly deal: () => Promise<T[] | null>,
		private readonly loads: (photo: T, askNow: boolean) => Promise<boolean>
	) {}

	/**
	 * Brings the next photo that can be shown to the front; false if there's none for now.
	 * One that can't be loaded is passed over only when a later one can: if none can, the server is
	 * in trouble, and they all keep their place for the next try.
	 */
	async next(overtaken: () => boolean = () => false): Promise<boolean> {
		const found = (await this.findNext(overtaken)) || (await this.findNew(overtaken));
		if (found && this.pushedOut.length) await this.takeBack(overtaken);
		if (!overtaken()) this.late.clear();
		return found;
	}

	private async findNew(overtaken: () => boolean): Promise<boolean> {
		// The last ones may be broken: then the server has new ones to go on with.
		if (overtaken() || Date.now() - this.askedInVain < ASK_AGAIN_MS) return false;
		if (!(await this.askForMore())) return false;
		// The next ones would be lost. Set here, because a try that's given up while they all hang gets
		// no further; findNext takes it back.
		if (this.pushedOut.length >= MOST_PUSHED_OUT) this.askedInVain = Date.now();
		if (await this.findNext(overtaken)) return true;
		// New ones can't be loaded either (Immich's photo storage is away, say). Asking each time would
		// use up the whole library.
		if (!overtaken()) this.askedInVain = Date.now();
		return false;
	}

	/**
	 * One can be loaded again. If one of those that were pushed out or passed over can be, too, then
	 * the server was in trouble and not these photos: they come back, before the others.
	 */
	private async takeBack(overtaken: () => boolean) {
		const pushedOut = this.pushedOut.splice(0);
		for (let i = 0; i < pushedOut.length && !overtaken(); i++) {
			this.late.delete(pushedOut[i]);
			const asked = Date.now();
			const ready = await this.isReady(pushedOut[i], true);
			if (overtaken() && (ready || Date.now() - asked < FRESH_MS)) {
				// Too late for this try: the next one takes the answer, or asks about the one after it.
				// (If this one hung, the others may as well: they stay out.)
				if (ready) this.came.set(pushedOut[i], Date.now());
				this.pushedOut.unshift(...pushedOut.slice(ready ? i : i + 1));
			} else if (ready) this.waiting.unshift(...pushedOut.slice(i));
			if (ready) return;
		}
	}

	/**
	 * Whether it can be shown now. A photo keeps the screen waiting only once: after a try was given
	 * up because of it, the answer is no until the others had their turn.
	 */
	async isReady(photo: T, askNow = false, overtaken = () => false, chances = 1): Promise<boolean> {
		const came = this.came.get(photo);
		this.came.delete(photo);
		if (came && Date.now() - came < FRESH_MS) return true;
		if (this.awaited.has(photo) || (askNow && this.askedAbout.has(photo))) this.late.add(photo);
		const refused = this.refused;
		const times = refused.get(photo) ?? 0;
		if (this.late.has(photo) || times >= chances) return false;
		const checks = askNow ? this.askedAbout : this.awaited;
		checks.add(photo);
		const ready = await this.loads(photo, askNow);
		checks.delete(photo);
		if (ready) this.late.delete(photo);
		else refused.set(photo, times + 1);
		if (ready && overtaken() && this.waiting.includes(photo)) this.came.set(photo, Date.now());
		return ready;
	}

	private async findNext(overtaken: () => boolean): Promise<boolean> {
		const photos = [...this.waiting];
		for (let i = 0; i < photos.length && !overtaken(); i++) {
			if (!(await this.isReady(photos[i], i > 0, overtaken)) || overtaken()) continue;
			// Those before it may have failed just before the server was back: one more try. Those that
			// hung get one as well, unless one of them still does.
			const hangs = (photo: T) => this.awaited.has(photo) || this.askedAbout.has(photo);
			if (!photos.slice(0, i).some(hangs)) this.late.clear();
			let first = 0;
			while (first < i && !overtaken() && !(await this.isReady(photos[first], true, overtaken, 2)))
				first++;
			if (overtaken()) return false;
			const passedOver = this.waiting.splice(0, this.waiting.indexOf(photos[first]));
			if (this.pushedOut.length) this.pushedOut.push(...passedOver);
			this.askedInVain = -Infinity;
			this.refused = new Map();
			return true;
		}
		if (!overtaken()) this.refused = new Map();
		return false;
	}

	/** One question at a time: a second answer would put its photos in place of the first one's. */
	private askForMore(): Promise<boolean> {
		return (this.asking ??= this.deal()
			.then((photos) => {
				if (photos) {
					if (this.pushedOut.length < MOST_PUSHED_OUT)
						this.pushedOut.push(...this.waiting.slice(0, -BATCH));
					this.waiting = [...this.waiting.slice(-BATCH), ...photos];
				}
				return !!photos?.length;
			})
			.finally(() => (this.asking = undefined)));
	}
}

/** Ends a request after five minutes. One that stops half way never ends by itself, and a browser has
 * only six connections to a server. (Older tablets don't have AbortSignal.timeout.) */
export function timeLimit(): AbortSignal {
	const limit = new AbortController();
	setTimeout(() => limit.abort(), 5 * 60_000);
	return limit.signal;
}

const KEPT = 'photosToCome';

/** Keeps the photos a screen still has to show while it reloads itself. `version` stands for the
 * photos and order that were chosen. */
export function keepPhotos<T>(photos: T[], version?: string | null) {
	try {
		sessionStorage.setItem(KEPT, JSON.stringify({ photos, version }));
	} catch {
		// Storage is full or blocked: the screen goes on with new photos.
	}
}

/** The photos kept before the reload, once; none if others were chosen since. */
export function keptPhotos<T>(version?: string | null): T[] {
	try {
		const kept = JSON.parse(sessionStorage.getItem(KEPT) ?? 'null');
		sessionStorage.removeItem(KEPT);
		return kept?.version === version ? kept.photos : [];
	} catch {
		return [];
	}
}
