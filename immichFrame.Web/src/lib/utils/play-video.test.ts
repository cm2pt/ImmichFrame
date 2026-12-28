import { describe, expect, it, vi } from 'vitest';
import { playVideo } from './play-video';

/** A video in a browser that refuses to play: `refusal` says what it answers, given `muted`. */
function video(refusal: (muted: boolean) => string | null, muted = false) {
	return {
		muted,
		play: vi.fn(async function (this: { muted: boolean }) {
			const name = refusal(this.muted);
			if (name) throw new DOMException('', name);
		})
	};
}

describe('a video on the frame', () => {
	// REGRESSION: with Video sound on, Safari and Chrome showed a still picture for every video
	// until somebody touched the page. The guide promised they'd play without sound.
	it('plays without sound when the browser refuses it with', async () => {
		const v = video((muted) => (muted ? null : 'NotAllowedError'));
		await playVideo(v);
		expect(v.muted).toBe(true);
		expect(v.play).toHaveBeenCalledTimes(2);
	});

	it('keeps its sound when it may play, or when it was only interrupted', async () => {
		for (const answer of [null, 'AbortError']) {
			const v = video(() => answer);
			await playVideo(v);
			expect(v.muted).toBe(false);
			expect(v.play).toHaveBeenCalledTimes(1);
		}
	});

	it('is left alone when even a silent one may not play', async () => {
		const v = video(() => 'NotAllowedError', true);
		await playVideo(v);
		expect(v.play).toHaveBeenCalledTimes(1);
	});
});
