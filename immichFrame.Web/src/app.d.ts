// See https://kit.svelte.dev/docs/types#app
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		interface PageState {
			/** A place in the admin page (its hash), pushed by the page itself: Back can go to it. */
			immichFrameAdmin?: boolean;
		}
		// interface Platform {}
	}
}

export {};
