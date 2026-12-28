import { afterEach, describe, expect, it, vi } from 'vitest';
import framePage from '$lib/components/home-page/home-page.svelte?raw';
import { keepPhotos, keptPhotos, PhotoQueue, timeLimit } from './photo-queue';

/** A server that deals `batches` one after the other (null: it can't) and can't load `broken`. */
function setUp(waiting: string[], batches: (string[] | null)[] = [], broken: string[] = []) {
	const server = { batches, broken: new Set(broken), deals: 0, onDeal: () => {} };
	const queue = new PhotoQueue<string>(
		async () => {
			server.deals++;
			server.onDeal();
			return server.batches.shift() ?? null;
		},
		async (photo) => !server.broken.has(photo) && !server.broken.has('all')
	);
	queue.waiting = waiting;
	return { queue, server };
}

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('PhotoQueue', () => {
	it('goes through the photos in order and asks for more when none is left', async () => {
		const { queue, server } = setUp(['1'], [['2', '3']]);

		expect(await queue.next()).toBe(true);
		expect(queue.waiting).toEqual(['1']);
		expect(server.deals).toBe(0);

		queue.waiting.shift();
		expect(await queue.next()).toBe(true);
		expect(queue.waiting).toEqual(['2', '3']);
	});

	it('passes over a photo that can not be loaded once a later one can', async () => {
		const { queue, server } = setUp(
			['deleted', 'deleted too', '3', '4'],
			[],
			['deleted', 'deleted too']
		);

		expect(await queue.next()).toBe(true);
		expect(queue.waiting).toEqual(['3', '4']);
		expect(server.deals).toBe(0);
	});

	// REGRESSION: every photo whose turn came while Immich was away was skipped for good: after 35
	// seconds, a frame showing the oldest photos first jumped from the 9th to the 20th.
	it('keeps them all in their place while the server is in trouble', async () => {
		const { queue, server } = setUp(['1', '2', '3'], [null, null], ['all']);

		expect(await queue.next()).toBe(false);
		expect(await queue.next()).toBe(false);
		expect(queue.waiting).toEqual(['1', '2', '3']);

		server.broken.clear();
		expect(await queue.next()).toBe(true);
		expect(queue.waiting).toEqual(['1', '2', '3']);
	});

	// A video is only fetched when its turn comes, by when the photos after it are there already.
	it('does not take photos it already has as a sign that the server is there', async () => {
		const queue = new PhotoQueue<string>(
			async () => null,
			async (photo, askNow) => photo !== 'video' && !askNow
		);
		queue.waiting = ['video', '2', '3'];

		expect(await queue.next()).toBe(false);
		expect(queue.waiting).toEqual(['video', '2', '3']);
	});

	it('does not pass over a photo that failed just before the server was back', async () => {
		const failed = new Set<string>();
		const queue = new PhotoQueue<string>(
			async () => null,
			async (photo) => photo !== '1' || failed.has(photo) || !failed.add(photo)
		);
		queue.waiting = ['1', '2'];

		expect(await queue.next()).toBe(true);
		expect(queue.waiting).toEqual(['1', '2']);
	});

	it('goes on with new photos when the last ones are broken', async () => {
		const { queue } = setUp(['broken'], [['2', '3']], ['broken']);

		expect(await queue.next()).toBe(true);
		expect(queue.waiting).toEqual(['2', '3']);
	});

	it('goes back to the old ones when the server is back by the time it gives new ones', async () => {
		const { queue, server } = setUp(['1'], [['2', '3']], ['all']);
		server.onDeal = () => server.broken.clear();

		expect(await queue.next()).toBe(true);
		expect(queue.waiting).toEqual(['1', '2', '3']);
	});

	// Immich answers but its photo storage is away: asking for more each time would use up the
	// library in an evening.
	it('asks for more only every ten minutes while new photos can not be loaded either', async () => {
		vi.useFakeTimers();
		const batch = (name: string) => Array.from({ length: 25 }, (_, i) => `${name}${i}`);
		const { queue, server } = setUp(batch('a'), [batch('b'), batch('c')], ['all']);

		expect(await queue.next()).toBe(false);
		vi.advanceTimersByTime(9 * 60_000);
		expect(await queue.next()).toBe(false);
		expect(server.deals).toBe(1);
		expect(queue.waiting).toEqual([...batch('a'), ...batch('b')]);

		vi.advanceTimersByTime(2 * 60_000);
		expect(await queue.next()).toBe(false);
		expect(queue.waiting).toEqual([...batch('b'), ...batch('c')]);
	});

	// REGRESSION: a screen that ran out of photos within those ten minutes showed an error page, even
	// when photos could be loaded again.
	it('asks for more again as soon as one can be loaded', async () => {
		const { queue, server } = setUp(['1'], [['2'], ['3']], ['all']);
		expect(await queue.next()).toBe(false);

		server.broken.clear();
		expect(await queue.next()).toBe(true);
		expect(queue.waiting).toEqual(['1', '2']);

		queue.waiting = [];
		expect(await queue.next()).toBe(true);
		expect(queue.waiting).toEqual(['3']);
	});

	it('does not hold back from asking because a slow try was overtaken', async () => {
		const answers: ((loaded: boolean) => void)[] = [];
		const queue = new PhotoQueue<string>(
			vi
				.fn()
				.mockResolvedValueOnce(['1'])
				.mockResolvedValueOnce(['2'])
				.mockResolvedValueOnce(['3']),
			() => new Promise<boolean>((resolve) => answers.push(resolve))
		);
		let overtaken = false;
		const first = queue.next(() => overtaken);
		await vi.waitFor(() => expect(answers).toHaveLength(1));

		overtaken = true;
		const second = queue.next();
		await vi.waitFor(() => expect(answers).toHaveLength(2));
		answers[1](true);
		expect(await second).toBe(true);
		expect(queue.waiting).toEqual(['2']);
		answers[0](true);
		expect(await first).toBe(false);

		queue.waiting = [];
		const third = queue.next();
		await vi.waitFor(() => expect(queue.waiting).toEqual(['3']));
		answers[2](true);
		expect(await third).toBe(true);
	});

	// REGRESSION: a slow first answer was asked for a second time, and the second one replaced the
	// first: the frame began at the 28th photo.
	it('asks once, however long the answer takes', async () => {
		let answer: (photos: string[]) => void = () => {};
		const deal = vi.fn(() => new Promise<string[]>((resolve) => (answer = resolve)));
		const queue = new PhotoQueue<string>(deal, async () => true);

		let overtaken = false;
		const first = queue.next(() => overtaken);
		overtaken = true;
		const second = queue.next();
		await vi.waitFor(() => expect(deal).toHaveBeenCalled());
		expect(deal).toHaveBeenCalledTimes(1);
		answer(['1', '2']);

		expect(await second).toBe(true);
		expect(await first).toBe(false);
		expect(queue.waiting).toEqual(['1', '2']);
	});

	it('keeps new photos that arrive while the old ones are being tried again', async () => {
		let answer: (photos: string[]) => void = () => {};
		let load: (loaded: boolean) => void = () => {};
		let tries = 0;
		const queue = new PhotoQueue<string>(
			() => new Promise<string[]>((resolve) => (answer = resolve)),
			() => (tries++ ? new Promise<boolean>((resolve) => (load = resolve)) : Promise.resolve(false))
		);
		queue.waiting = ['1'];
		let overtaken = false;
		const first = queue.next(() => overtaken);
		await vi.waitFor(() => expect(tries).toBe(1));
		await new Promise((resolve) => setTimeout(resolve));

		overtaken = true;
		const second = queue.next();
		answer(['2', '3']);
		await vi.waitFor(() => expect(queue.waiting).toEqual(['1', '2', '3']));
		load(true);

		expect(await second).toBe(true);
		expect(await first).toBe(false);
		expect(queue.waiting).toEqual(['1', '2', '3']);
	});

	describe('when a photo hangs', () => {
		/** `loads` as in the queue. Each new try overtakes the last one, as the screen does after ten seconds. */
		function tries(
			waiting: string[],
			loads: (photo: string, askNow: boolean) => Promise<boolean>,
			more: string[] | null = null
		) {
			const queue = new PhotoQueue<string>(async () => more, loads);
			queue.waiting = waiting;
			let newest = 0;
			return {
				queue,
				next: () => {
					const mine = ++newest;
					return queue.next(() => mine !== newest);
				},
				soon: () => new Promise((resolve) => setTimeout(resolve))
			};
		}
		const never = new Promise<boolean>(() => {});

		// REGRESSION: every new try waited for the same photo, so one that hung stopped the frame for good.
		it('goes on with a later one, however many hang', async () => {
			const { queue, next, soon } = tries(['hangs', 'hangs too', '3', '4'], (photo) =>
				photo.startsWith('hangs') ? never : Promise.resolve(true)
			);
			next();
			await soon();
			next();
			await soon();

			expect(await next()).toBe(true);
			expect(queue.waiting).toEqual(['3', '4']);
		});

		it('shows it after all when it was only slow and no later one could be shown', async () => {
			let arrive: (loaded: boolean) => void = () => {};
			const slow = new Promise<boolean>((resolve) => (arrive = resolve));
			const { queue, next, soon } = tries(['slow', 'broken'], (photo) =>
				photo === 'slow' ? slow : Promise.resolve(false)
			);
			next();
			await soon();
			expect(await next()).toBe(false);
			expect(queue.waiting).toEqual(['slow', 'broken']);

			arrive(true);
			await soon();
			expect(await next()).toBe(true);
			expect(queue.waiting).toEqual(['slow', 'broken']);
		});

		/** A server whose photos hang until it's back, and the `broken` ones from then on, too. */
		function hangingServer(...broken: string[]) {
			const answer: Record<string, (loaded: boolean) => void> = {};
			const asked: string[] = [];
			let back = false;
			return {
				asked,
				giveUp: (...photos: string[]) => photos.forEach((photo) => answer[photo](false)),
				comeBack: () => (back = true),
				loads: (photo: string) => {
					asked.push(photo);
					if (back && !broken.includes(photo)) return Promise.resolve(true);
					return new Promise<boolean>((resolve) => (answer[photo] = resolve));
				}
			};
		}

		// REGRESSION: each was asked for again as soon as its request had ended. Six or more in a row took
		// all the connections a browser has, and the frame stopped for good.
		it('does not ask again for those that hung while one still hangs', async () => {
			const server = hangingServer('1', '2', '3');
			const { queue, next, soon } = tries(['1', '2', '3', '4'], server.loads);
			for (let i = 0; i < 3; i++) {
				next();
				await soon();
			}
			server.giveUp('1', '2');
			server.comeBack();
			await soon();

			expect(await next()).toBe(true);
			expect(queue.waiting).toEqual(['4']);
			expect(server.asked).toEqual(['1', '2', '3', '4']);
		});

		it('does not ask again for one that hung while only the first one still hangs', async () => {
			const answer: Record<string, (loaded: boolean) => void> = {};
			const asked: string[] = [];
			const { queue, next, soon } = tries(['1', '2', '3', '4'], (photo) => {
				asked.push(photo);
				return new Promise<boolean>((resolve) => (answer[photo] = resolve));
			});
			next();
			await soon();
			next();
			await soon();
			const newest = next();
			await soon();
			answer['2'](false);
			await soon();
			answer['3'](true);

			expect(await newest).toBe(true);
			expect(queue.waiting).toEqual(['3', '4']);
			expect(asked).toEqual(['1', '2', '3']);
		});

		it('shows one that an earlier try got late, without asking again', async () => {
			const answer: Record<string, (loaded: boolean) => void> = {};
			const asked: string[] = [];
			const { queue, next, soon } = tries(['1', '2', '3', '4'], (photo) => {
				asked.push(photo);
				return new Promise<boolean>((resolve) => (answer[photo] = resolve));
			});
			for (let i = 0; i < 3; i++) {
				next();
				await soon();
			}
			const newest = next();
			await soon();
			answer['1'](false);
			answer['2'](true);
			await soon();
			answer['4'](true);

			expect(await newest).toBe(true);
			expect(queue.waiting).toEqual(['2', '3', '4']);
			expect(asked).toEqual(['1', '2', '3', '4']);
		});

		it('does not take an old good answer as a sign that the server is there', async () => {
			const answer: Record<string, (loaded: boolean) => void> = {};
			const asked: string[] = [];
			const { queue, next, soon } = tries(['1', '2', '3'], (photo) => {
				asked.push(photo);
				return new Promise<boolean>((resolve) => (answer[photo] = resolve));
			});
			for (let i = 0; i < 3; i++) {
				next();
				await soon();
			}
			answer['2'](true);
			await soon();
			vi.setSystemTime(Date.now() + 60_000);

			next();
			await soon();
			expect(queue.waiting).toEqual(['1', '2', '3']);
			expect(asked).toEqual(['1', '2', '3', '2']);
		});

		it('keeps them all in their place when it was the server that hung', async () => {
			const server = hangingServer();
			const { queue, next, soon } = tries(['1', '2', '3', '4'], server.loads);
			for (let i = 0; i < 3; i++) {
				next();
				await soon();
			}
			server.giveUp('1', '2', '3');
			server.comeBack();
			await soon();

			expect(await next()).toBe(true);
			expect(queue.waiting).toEqual(['1', '2', '3', '4']);
		});

		it('starts over once none of them could be shown', async () => {
			const server = hangingServer();
			const { queue, next, soon } = tries(['1', '2'], server.loads);
			for (let i = 0; i < 2; i++) {
				next();
				await soon();
			}
			expect(await next()).toBe(false);
			server.giveUp('1', '2');
			server.comeBack();
			await soon();

			expect(await next()).toBe(true);
			expect(queue.waiting).toEqual(['1', '2']);
			expect(server.asked).toEqual(['1', '2', '1']);
		});

		it('goes on with new ones at once when the last one hangs', async () => {
			const { queue, next, soon } = tries(
				['hangs'],
				(photo) => (photo === 'hangs' ? never : Promise.resolve(true)),
				['2', '3']
			);
			next();
			await soon();

			expect(await next()).toBe(true);
			expect(queue.waiting).toEqual(['2', '3']);
		});

		// Asking the server about a photo it has already can take long, too.
		it('gives one that is there its turn while an earlier try still asks about it', async () => {
			let arrive: (loaded: boolean) => void = () => {};
			const slow = new Promise<boolean>((resolve) => (arrive = resolve));
			const { queue, next, soon } = tries(['slow', '2'], (photo, askNow) =>
				photo === 'slow' ? slow : askNow ? never : Promise.resolve(true)
			);
			next();
			await soon();
			next();
			await soon();
			arrive(true);
			await soon();
			expect(await next()).toBe(true);
			expect(queue.waiting.shift()).toBe('slow');

			expect(await next()).toBe(true);
			expect(queue.waiting).toEqual(['2']);
		});

		/** What a screen shows that gives each try ten seconds, for that long. */
		async function screen(queue: PhotoQueue<string>, seconds: number) {
			vi.useFakeTimers();
			const shown: string[] = [];
			let newest = 0;
			for (let at = 0; at < seconds; at += 10) {
				const mine = ++newest;
				void queue
					.next(() => mine !== newest)
					.then((found) => {
						if (found && mine === newest) shown.push(queue.waiting.shift()!);
					});
				await vi.advanceTimersByTimeAsync(10_000);
			}
			return shown;
		}

		/** Photos 1 to 25 waiting, 25 more in each list; those `away()` names hang for 100 seconds. */
		function library(away: (photo: number, now: number) => boolean, broken = 0, takes = 100) {
			vi.useFakeTimers();
			const start = Date.now();
			const batch = (first: number) => Array.from({ length: 25 }, (_, i) => `${first + i}`);
			const deal = vi.fn(async () => batch(deal.mock.calls.length * 25 + 1));
			const queue = new PhotoQueue<string>(deal, async (photo) => {
				const hangs = away(+photo, (Date.now() - start) / 1000);
				await new Promise((resolve) => setTimeout(resolve, hangs ? 100_000 : takes));
				return !hangs && +photo > broken;
			});
			queue.waiting = batch(1);
			return { queue, deal };
		}

		// REGRESSION: each new list pushed out 25 photos that were never shown. A photo storage that was
		// away for five minutes cost 77 of them.
		it('goes on where it was when the photo storage was away for a while', async () => {
			const { queue, deal } = library((_, now) => now < 9 * 60);

			const shown = (await screen(queue, 15 * 60)).map(Number);
			// The first ones may still hang when it's back.
			expect(shown[0]).toBeLessThan(10);
			expect(shown).toEqual(shown.map((_, i) => shown[0] + i));
			expect(shown.length).toBeGreaterThan(30);
			expect(deal.mock.calls.length).toBeGreaterThan(1);
		});

		// The found one and the question about a kept one together took longer than a try has.
		it('does so as well when the server is slow at first', async () => {
			const { queue } = library((_, now) => now < 9 * 60, 0, 6_000);

			const shown = (await screen(queue, 20 * 60)).map(Number);
			expect(shown[0]).toBeLessThan(10);
			expect(shown).toEqual(shown.map((_, i) => shown[0] + i));
			expect(shown.length).toBeGreaterThan(30);
		});

		it('leaves only the broken ones out then', async () => {
			const { queue } = library((_, now) => now < 9 * 60, 15);

			expect((await screen(queue, 15 * 60)).slice(0, 3)).toEqual(['16', '17', '18']);
		});

		// The first one it asked about was broken, and its answer came after the try was given up.
		it('leaves only the broken ones out as well when the server is slow at first', async () => {
			const { queue } = library((_, now) => now < 9 * 60, 3, 6_000);

			const shown = await screen(queue, 20 * 60);
			expect(shown).toEqual(expect.arrayContaining(['4', '5', '6', '7', '8', '9', '10']));
		});

		it('keeps no more than a hundred for later, and then asks for more only every ten minutes', async () => {
			const { queue, deal } = library((_, now) => now < 5 * 60 * 60);
			await screen(queue, 25 * 60);

			const before = deal.mock.calls.length;
			await screen(queue, 60 * 60);
			expect(deal.mock.calls.length - before).toBeLessThanOrEqual(6);

			expect(+(await screen(queue, 4 * 60 * 60))[0]).toBeLessThan(10);
			expect(queue.waiting.length).toBeLessThan(175);
		});

		it('leaves a long row that hangs behind, and does not wait for it again', async () => {
			const { queue } = library((photo) => photo <= 60);

			const shown = await screen(queue, 15 * 60);
			expect(+shown[0]).toBeGreaterThan(60);
			expect(+shown[0]).toBeLessThan(80);
			expect(shown.length).toBeGreaterThan(20);
		});

		// REGRESSION: a video is asked about at each try. When every answer took longer than a try
		// has, it came while the next one was asked about and was forgotten: the frame stopped.
		it('shows them all when every answer takes longer than a try has', async () => {
			const queue = new PhotoQueue<string>(
				async () => null,
				() => new Promise((resolve) => setTimeout(() => resolve(true), 12_000))
			);
			queue.waiting = ['1', '2', '3', '4', '5'];

			expect(await screen(queue, 3 * 60)).toEqual(['1', '2', '3', '4', '5']);
		});

		// REGRESSION: each try began again with the broken ones. When the server took too long to say no
		// to all of them, no try ever got past them: the frame stood still for as long as it was slow.
		it.each([
			[1, 6_000],
			[2, 3_000],
			[3, 7_000],
			[5, 1_000],
			[20, 400]
		])('gets past %i broken ones in a row when every answer takes %i ms', async (broken, takes) => {
			const queue = new PhotoQueue<string>(
				async () => null,
				(photo) => new Promise((resolve) => setTimeout(() => resolve(+photo > broken), takes))
			);
			queue.waiting = Array.from({ length: broken + 3 }, (_, i) => `${i + 1}`);

			expect(await screen(queue, 3 * 60)).toEqual([1, 2, 3].map((i) => `${broken + i}`));
		});

		it('asks them again at their turn once one was found', async () => {
			const away = new Set(['1', '2']);
			const asked: string[] = [];
			const { queue, next } = tries(['1', '2', '3'], async (photo) => {
				asked.push(photo);
				if (photo === '3') away.clear();
				return !away.has(photo);
			});

			expect(await next()).toBe(true);
			expect(queue.waiting.shift()).toBe('1');
			expect(await next()).toBe(true);
			expect(queue.waiting).toEqual(['2', '3']);
			expect(asked).toEqual(['1', '2', '3', '1', '2']);
		});

		it('asks a refused one again as soon as the others had their turn', async () => {
			const refused = new Set(['1', '2']);
			let deals = 0;
			const queue = new PhotoQueue<string>(
				() => (deals++, new Promise<null>(() => {})),
				async (photo) => !refused.has(photo)
			);
			queue.waiting = ['1', '2'];
			let overtaken = false;
			queue.next(() => overtaken);
			await vi.waitFor(() => expect(deals).toBe(1));

			// The list hangs, and meanwhile the server gives the photos again.
			overtaken = true;
			refused.clear();
			expect(await queue.next()).toBe(true);
			expect(queue.waiting).toEqual(['1', '2']);
		});

		it('still asks those once more that failed just before the server was back, however slow it is', async () => {
			vi.useFakeTimers();
			const start = Date.now();
			const queue = new PhotoQueue<string>(
				async () => null,
				() => {
					const away = Date.now() - start < 5_000;
					return new Promise((resolve) => setTimeout(() => resolve(!away), 3_000));
				}
			);
			queue.waiting = ['1', '2', '3', '4'];

			expect(await screen(queue, 60)).toEqual(['1', '2', '3', '4']);
		});

		it('shows an earlier one that it asked about again and got late, too', async () => {
			const answers: ((loaded: boolean) => void)[] = [];
			let asked = 0;
			const { queue, next, soon } = tries(['1', '2'], (photo) => {
				if (++asked < 3) return Promise.resolve(photo === '2');
				return new Promise((resolve) => answers.push(resolve));
			});
			next();
			await soon();
			next();
			await soon();
			answers[0](true);
			await soon();

			expect(await next()).toBe(true);
			expect(queue.waiting).toEqual(['1', '2']);
			expect(asked).toBe(4);
		});

		/** Thirty wait and can't be loaded: the first five are pushed out by '31', which can. */
		function pushedOut(loads: (photo: string, askNow: boolean) => boolean | Promise<boolean>) {
			const queue = new PhotoQueue<string>(
				async () => ['31'],
				async (photo, askNow) => photo === '31' || loads(photo, askNow)
			);
			queue.waiting = Array.from({ length: 30 }, (_, i) => `${i + 1}`);
			return queue;
		}

		it('does not take one it already has as a sign that those pushed out can be loaded again', async () => {
			const queue = pushedOut((photo, askNow) => photo === '2' && !askNow);

			expect(await queue.next()).toBe(true);
			expect(queue.waiting).toEqual(['31']);
		});

		it.each([true, false])(
			'leaves those pushed out alone once something newer has taken over (loaded: %s)',
			async (loaded) => {
				let answer: ((loaded: boolean) => void) | undefined;
				const asked: string[] = [];
				const queue = pushedOut((photo) => {
					asked.push(photo);
					if (photo !== '1' || asked.length < 30) return false;
					return new Promise((resolve) => (answer = resolve));
				});
				let overtaken = false;
				const slow = queue.next(() => overtaken);
				await vi.waitFor(() => expect(answer).toBeDefined());

				overtaken = true;
				answer!(loaded);
				await slow;
				expect(queue.waiting).toEqual(['31']);
				expect(asked.at(-1)).toBe('1');
			}
		);

		it('asks about no other of those pushed out when the first one hung', async () => {
			const asked: string[] = [];
			const queue = pushedOut((photo) => {
				asked.push(photo);
				if (photo !== '1' || asked.length < 30) return false;
				return new Promise((resolve) => setTimeout(() => resolve(false), 100_000));
			});

			await screen(queue, 200);
			expect(asked.at(-1)).toBe('1');
		});

		it('asks nothing more in a try that was overtaken', async () => {
			const answers: ((loaded: boolean) => void)[] = [];
			const asked: string[] = [];
			const { next, soon } = tries(['1', '2', '3', '4'], (photo) => {
				asked.push(photo);
				if (asked.length > 4) return new Promise((resolve) => answers.push(resolve));
				return Promise.resolve(photo === '4');
			});
			next();
			await soon();
			expect(asked).toEqual(['1', '2', '3', '4', '1']);

			next();
			await soon();
			expect(asked).toEqual(['1', '2', '3', '4', '1', '4']);
			answers[0](false);
			await soon();
			expect(asked).toHaveLength(6);
		});

		it('waits only once for the second one of a pair, too', () => {
			expect(framePage).toContain('await queue.isReady(queue.waiting[1])');
		});

		it('gives its request up after five minutes, and with it the connection', () => {
			vi.useFakeTimers();
			const limit = timeLimit();
			vi.advanceTimersByTime(299_000);
			expect(limit.aborted).toBe(false);
			vi.advanceTimersByTime(2_000);
			expect(limit.aborted).toBe(true);

			expect(framePage.match(/api\.getAsset\(/g)).toHaveLength(2);
			expect(framePage.match(/signal: timeLimit\(\)/g)).toHaveLength(2);
		});
	});

	it('leaves the queue alone when that happens while it asks for an earlier one again', async () => {
		let answer: (loaded: boolean) => void = () => {};
		const asked: string[] = [];
		const queue = new PhotoQueue<string>(
			async () => null,
			(photo) => {
				asked.push(photo);
				if (asked.length < 3) return Promise.resolve(photo === '2');
				return new Promise<boolean>((resolve) => (answer = resolve));
			}
		);
		queue.waiting = ['1', '2', '3'];
		let overtaken = false;
		const slow = queue.next(() => overtaken);
		await vi.waitFor(() => expect(asked).toEqual(['1', '2', '1']));

		overtaken = true;
		answer(false);
		expect(await slow).toBe(false);
		expect(queue.waiting).toEqual(['1', '2', '3']);
	});

	it('leaves the queue alone once something newer has taken over', async () => {
		const { queue, server } = setUp(['broken', '2'], [], ['broken']);

		expect(await queue.next(() => true)).toBe(false);
		expect(queue.waiting).toEqual(['broken', '2']);
		expect(server.deals).toBe(0);
	});
});

describe('photos kept over a reload', () => {
	function storage() {
		const items = new Map<string, string>();
		vi.stubGlobal('sessionStorage', {
			getItem: (key: string) => items.get(key) ?? null,
			setItem: (key: string, value: string) => items.set(key, value),
			removeItem: (key: string) => items.delete(key)
		});
	}

	// REGRESSION: a saved look setting reloads the screen, and the photos it still had were lost: a
	// frame showing the oldest photos first jumped from the 16th to the 28th.
	it('are there again, once', () => {
		storage();
		keepPhotos(['1', '2'], 'v1');
		expect(keptPhotos('v1')).toEqual(['1', '2']);
		expect(keptPhotos('v1')).toEqual([]);
	});

	it('are dropped when other photos or another order were chosen', () => {
		storage();
		keepPhotos(['1', '2'], 'v1');
		expect(keptPhotos('v2')).toEqual([]);
	});

	it('are not needed: a screen without storage goes on with new ones', () => {
		vi.stubGlobal('sessionStorage', undefined);
		expect(() => keepPhotos(['1'], 'v1')).not.toThrow();
		expect(keptPhotos('v1')).toEqual([]);
	});

	it('are kept each time: the frame page has one way to reload itself', () => {
		expect(framePage.match(/location\.reload\(/g)).toHaveLength(1);
		expect(framePage).toMatch(/keepPhotos\([^)]*\);\s+window\.location\.reload\(/);
	});

	// REGRESSION: a photo change that began while the settings were on their way was cut off by the
	// reload, and the photos it was getting were lost.
	it('are not cut off by new settings while the next ones are on their way', () => {
		const answered = framePage.slice(framePage.indexOf('await api.getConfig('));
		const check = answered.indexOf('if (isHandlingAssetTransition) return;');
		expect(check).toBeGreaterThan(-1);
		expect(check).toBeLessThan(answered.indexOf('reload(['));
	});
});
