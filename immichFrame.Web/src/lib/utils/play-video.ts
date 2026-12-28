/** Starts a video. Browsers can refuse sound until somebody touches the page, which nobody does
 * with a frame on a wall: then it plays without. (The next video tries with sound again.) */
export async function playVideo(video: Pick<HTMLVideoElement, 'muted' | 'play'>) {
	try {
		await video.play();
	} catch (e) {
		if (video.muted || (e as DOMException).name !== 'NotAllowedError') return;
		video.muted = true;
		await video.play().catch(() => {});
	}
}
