<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import { pushState, replaceState } from '$app/navigation';
	import { page as route } from '$app/state';
	import { fade } from 'svelte/transition';
	import { fly } from './motion';
	import { SPLIT_MEDIA } from './idiom';
	import { cubicOut } from 'svelte/easing';
	import type { ScreenDto, ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
	import * as adminApi from '$lib/services/admin';
	import Btn from './btn.svelte';
	import { poll, whenBack, type Poller, type PollResult } from './admin-poll';
	import Glyph from './glyph.svelte';
	import { hashOf, pages, parsePlace, type PageId, type Place } from './admin-place';
	import { invalidFormats } from './format-presets';
	import type { AdminEditor } from './admin-editor.svelte';
	import {
		accountLabel,
		libraryFor,
		loadLibraries,
		peekLibrary,
		recheckLibraries
	} from './admin-library.svelte';
	import {
		editShortcut,
		fieldHasOwnRedo,
		modalInPage,
		typingInPage,
		type SaveEngine
	} from './admin-save.svelte';
	import { sidebarLabel, sidebarRing, sidebarSelected } from './sidebar-row';
	import { AdminPreview } from './admin-preview.svelte';
	import LargeTitle from './large-title.svelte';
	import PaneBar from './pane-bar.svelte';
	import LivePreview from './live-preview.svelte';
	import PageSecurity from './page-security.svelte';
	import PageAdvanced from './page-advanced.svelte';
	import FrameStatus, {
		brokenAccounts,
		frameAccounts,
		pageIndexOf,
		previewable
	} from './frame-status.svelte';
	import { noAnswer, sidebarStatus } from './frame-status';
	import PageLook from './page-look.svelte';
	import PagePhotos from './page-photos.svelte';
	import PageScreens from './page-screens.svelte';
	import RecentActivity from './recent-activity.svelte';
	import SettingsBackup from './settings-backup.svelte';
	import UpNext from './up-next.svelte';
	import SettingsSearch, { type SearchHit } from './settings-search.svelte';
	import AlertDialog, { type AlertButton } from './alert-dialog.svelte';
	import { restoredToast } from './history-words';
	import { bottomInset, easeDownMs } from './save-bar-inset';
	import { FocusKeeper, pageTitle, WAITING } from './focus-keep';
	import {
		errorSubject,
		lockWords,
		offersUndo,
		othersWaiting,
		problemSubject,
		revertedWords,
		toastMs,
		toastSpoken,
		waitingWords
	} from './save-bar-words';

	interface Props {
		editor: AdminEditor;
		/** Saves the edits as they're made, one at a time, and undoes them. */
		engine: SaveEngine;
		/** Loads the settings again from the server (after a restore). */
		onreload: () => Promise<void>;
		/** Reload in the "changed somewhere else" bar: theirs replaces the edits. */
		onreloadtheirs: () => void;
		onlogout: () => void;
	}

	let { editor, engine, onreload, onreloadtheirs, onlogout }: Props = $props();

	// Changes apply as they're made, as in System Settings: the engine saves a moment after the
	// last one, or once a text field is left (never half-typed), and never while a sheet or an
	// alert is open. A change that can't be saved waits, with the bar saying why.
	$effect(() => {
		// Every edit (the changed keys are worked out again each time) starts the wait over.
		// (Set back by hand, the engine drops a failed save's message instead.)
		void editor.changedKeys;
		untrack(() => engine.edited());
	});

	// Alerts: Lock while a change can't be saved yet.
	let alert: { title: string; message?: string; buttons: AlertButton[] } | null = $state(null);
	async function lock() {
		// A refusal, a problem to fix or the paused conflict asks straight away; a failure that
		// may go through (the server didn't answer) is tried once more first.
		if (editor.dirty && barVisible && !(saveFailed && engine.errorRetry)) {
			askLockAnyway();
			return;
		}
		// Waits for a save in flight, then saves what's left: Lock never leaves a change behind.
		if (await engine.flush()) signOut();
		// It didn't go through (refused, or the server didn't answer): the same question. (The
		// conflict asks its own; a signed-out page is already on its way to the sign-in.)
		else if (editor.dirty && barVisible && engine.conflict !== 'asking') askLockAnyway();
	}
	function askLockAnyway() {
		alert = {
			...lockWords(editor.changeCount, waiting, barText),
			buttons: [
				{
					label: 'Lock Anyway',
					role: 'destructive',
					onclick: () => {
						alert = null;
						engine.reset();
						editor.discard();
						signOut();
					}
				},
				{ label: 'Cancel', role: 'cancel', preferred: true, onclick: () => (alert = null) }
			]
		};
	}
	// Replacing the document (an undo, Revert, a restore) re-renders every page's controls, and
	// focus on one of them would fall to <body>. After an undo or Revert it goes to the control
	// the change came from; after anything else, back to the same control in its new form; when
	// that control is gone, to the page title (focus-keep.ts).
	const keeper = new FocusKeeper(() => document);
	$effect.pre(() => {
		void editor.changedKeys;
		if (untrack(() => editor.dirty)) keeper.edited();
	});
	$effect.pre(() => keeper.undoable(engine.undoDepth));
	$effect.pre(() => {
		void editor.version;
		untrack(() => keeper.replacing(engine.undoDepth));
	});
	$effect(() => {
		void editor.version;
		// Asked again each frame while a sheet or an alert (Reload's) keeps the page inert.
		let frame = requestAnimationFrame(function settle() {
			if (keeper.settle() === WAITING) frame = requestAnimationFrame(settle);
		});
		return () => cancelAnimationFrame(frame);
	});
	// Undo (⌘Z, or the toast's): steps back one save, and focus follows the change back.
	function undo() {
		const version = editor.version;
		const undoing = keeper.undoing(editor.dirty);
		engine.dismiss();
		void engine.undo().then(() => keeper.undone(undoing, editor.version !== version));
	}
	// Undo in the toast: the toast goes, so focus waits on the page title (rather than on a
	// button that is about to disappear) until the change's control is back.
	function undoFromToast() {
		pageTitle(document)?.focus({ preventScroll: true });
		undo();
	}
	// Revert (in the bar while a change can't be saved) puts the settings back as last saved;
	// the bar goes, so focus waits on the page title, then goes back to the setting, and a short
	// toast says it happened (VoiceOver reads it).
	function revert() {
		const count = editor.changeCount;
		pageTitle(document)?.focus({ preventScroll: true });
		keeper.reverting();
		editor.discard();
		engine.show({ text: revertedWords(count) });
	}

	// Where you are lives in the URL hash, one level per segment: "#look/captions",
	// "#photos/account-2". On phones an empty hash is the root list, like iOS Settings. Every
	// move is a history entry, so the browser's Back and the iPhone's swipe go up one level.
	const readPlace = (): Place => {
		if (typeof window === 'undefined') return parsePlace('');
		const place = parsePlace(window.location.hash);
		// An address the page can't show as written (#photos/account-1x, #nowhere) is corrected
		// in place to what it shows, not left in the address bar (and the history) as it was.
		if (window.location.hash && window.location.hash !== hashOf(place))
			// Every place is this same page with another hash (or none), so there's no route for
			// resolve() to build. SvelteKit's own pushState/replaceState keep its router in step;
			// calling history's directly works too, but SvelteKit warns about it.
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- this page, another hash
			replaceState(hashOf(place) || window.location.pathname + window.location.search, route.state);
		return place;
	};
	const start = readPlace();
	let hashPage: PageId | null = $state(start.page);
	let page: PageId = $derived(hashPage ?? 'photos');
	let current = $derived(pages.find((p) => p.id === page)!);

	// Photos drills into one account (when there are several): its name becomes the page's
	// title. Slideshow & Look drills into Clock & Captions the same way.
	let photosAccount: number | null = $state(start.account);
	let lookCaptions = $state(start.captions);
	let lookWeather = $state(start.weather);
	// While search has a query, its results replace the sections list.
	let phoneSearching = $state(false);
	let phoneQuery = $state('');
	let phoneSearchEngaged = $state(false);
	let sidebarSearching = $state(false);

	// Going back returns focus to the row you went in by, as iOS returns VoiceOver to it: the
	// element (with an id) last activated on each screen is remembered.
	const openedFrom: Record<string, string> = {};
	$effect(() => {
		const remember = (e: Event) => {
			const id = (e.target as HTMLElement | null)?.closest('[id]')?.id;
			if (id) openedFrom[window.location.hash] = id;
		};
		document.addEventListener('click', remember, true);
		return () => document.removeEventListener('click', remember, true);
	});
	// Moving to another screen never leaves keyboard and VoiceOver focus on nothing: if the
	// control that had it went away with the old screen, the row you came from (going back) or
	// the new screen's title takes it.
	$effect(() => {
		void hashOf({
			page: hashPage,
			account: photosAccount,
			captions: lookCaptions,
			weather: lookWeather
		});
		const frame = requestAnimationFrame(() => {
			const active = document.activeElement;
			if (active && active !== document.body && active.isConnected) return;
			const row = openedFrom[window.location.hash];
			const back = row ? document.getElementById(row) : null;
			if (back && back.getClientRects().length) {
				back.focus({ preventScroll: true });
				return;
			}
			const heading = [...document.querySelectorAll<HTMLElement>('[data-page-title]')].find(
				(h) => h.getClientRects().length > 0
			);
			heading?.focus({ preventScroll: true });
		});
		return () => cancelAnimationFrame(frame);
	});
	// Any change of place becomes a history entry (marked, so Back knows it can go back).
	// A link to an account that doesn't exist (#photos/account-9) shows the list, and its
	// address says so too (corrected in place, not as a new history entry).
	$effect(() => {
		if (
			hashPage === 'photos' &&
			photosAccount !== null &&
			!editor.settings.Accounts?.[photosAccount]
		) {
			untrack(() => {
				replaceNext = true;
				photosAccount = null;
			});
		}
	});
	// Going up without history of our own to go back through (opened at a deep link, or after
	// a reload) replaces the entry instead of adding one: an added entry would make the next
	// Back step down into the child again, for ever.
	let replaceNext = false;
	// For the Mac toolbar's back and forward arrows: how far back and forward our own history goes.
	let histDepth = $state(0);
	let forwardSteps = $state(0);
	$effect(() => {
		const want = hashOf({
			page: hashPage,
			account: photosAccount,
			captions: lookCaptions,
			weather: lookWeather
		});
		if (want === window.location.hash) return;
		const url = want || window.location.pathname;
		if (replaceNext) {
			replaceNext = false;
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- this page, another hash
			replaceState(url, route.state);
		} else {
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- this page, another hash
			pushState(url, { immichFrameAdmin: true });
			histDepth++;
			forwardSteps = 0;
		}
	});
	// Going back returns to where you were on that screen, as iOS does: each place remembers
	// its scroll position (the browser's own restoring can't, since the page re-renders).
	const scrollMemory: Record<string, number> = {};
	$effect(() => {
		history.scrollRestoration = 'manual';
		const remember = () => (scrollMemory[window.location.hash] = window.scrollY);
		window.addEventListener('scroll', remember, { passive: true });
		return () => window.removeEventListener('scroll', remember);
	});
	async function applyPlace() {
		const p = readPlace();
		hashPage = p.page;
		photosAccount = p.account;
		lookCaptions = p.captions;
		lookWeather = p.weather;
		const y = scrollMemory[window.location.hash] ?? 0;
		await tick();
		// Twice: once now, and once after anything the screen lays out on its first frame.
		window.scrollTo({ top: y });
		requestAnimationFrame(() => window.scrollTo({ top: y }));
	}

	// The Mac sidebar is one stop for Tab, as in System Settings: ↑ and ↓ (Home, End) move the
	// selection and open that page; Tab lands on the selected section.
	function sidebarKey(e: KeyboardEvent) {
		const at = pages.findIndex((p) => p.id === page);
		const keys: Record<string, number> = {
			ArrowDown: Math.min(at + 1, pages.length - 1),
			ArrowUp: Math.max(at - 1, 0),
			Home: 0,
			End: pages.length - 1
		};
		const to = keys[e.key];
		if (to === undefined) return;
		e.preventDefault();
		go(pages[to].id);
		tick().then(() => document.getElementById(`sidebar-${pages[to].id}`)?.focus());
	}

	// Choosing a section, even the current one, goes to its top level, as System Settings does.
	function go(id: PageId | null) {
		lookCaptions = false;
		lookWeather = false;
		photosAccount = null;
		hashPage = id;
		window.scrollTo({ top: 0 });
	}
	let drill: { title: string; back: string; intro?: string } | null = $derived.by(() => {
		if (page === 'photos' && photosAccount !== null) {
			const account = editor.settings.Accounts?.[photosAccount];
			if (account)
				return { title: accountLabel(account, photosAccount, libraryFor(account)), back: 'Photos' };
		}
		if (page === 'look' && lookCaptions)
			return {
				title: 'Clock & Captions',
				back: 'Slideshow & Look',
				intro: 'What shows over each photo, and how it looks.'
			};
		if (page === 'look' && lookWeather)
			return {
				title: 'Weather & Calendars',
				back: 'Slideshow & Look',
				intro: 'Shown with the clock, in the corners of every slide.'
			};
		return null;
	});
	let title = $derived(drill?.title ?? current.title);
	// The window and tab say where you are, like the title bar of System Settings.
	$effect(() => {
		// On a phone the empty hash is the list of pages; on a computer it shows Photos.
		const onList = hashPage === null && !matchMedia(SPLIT_MEDIA).matches;
		document.title = onList ? 'ImmichFrame Admin' : `${title} – ImmichFrame Admin`;
	});
	let backLabel = $derived(drill?.back ?? 'ImmichFrame');
	function back() {
		// Opened straight at a deep link there's nothing of ours to go back to: go up instead.
		// history.back() lands in applyPlace, which restores the parent's scroll position.
		if (route.state.immichFrameAdmin) history.back();
		else {
			replaceNext = true;
			if (drill) {
				if (page === 'photos') photosAccount = null;
				else {
					lookCaptions = false;
					lookWeather = false;
				}
			} else go(null);
			window.scrollTo({ top: 0 });
		}
	}

	// Search: switch page, then scroll to the row and highlight it, like System Settings.
	// While a jump scrolls, the "keep focus clear of the save bar" nudge stays out of its way.
	let jumping = false;
	async function jumpTo(hit: SearchHit) {
		go(hit.page as PageId);
		lookCaptions = hit.sub === 'captions';
		lookWeather = hit.sub === 'weather';
		if (hit.account !== undefined) photosAccount = hit.account;
		await tick();
		window.dispatchEvent(new CustomEvent('if-reveal', { detail: hit.title }));
		await new Promise((r) => setTimeout(r, 260));
		const find = (title: string) =>
			document.querySelector<HTMLElement>(`[data-setting="${CSS.escape(title)}"]`) ??
			document.querySelector<HTMLElement>(`section[aria-label="${CSS.escape(title)}"]`);
		// A hidden row (the time format under a switched-off Clock) lands on what shows it.
		const target = [hit.title, ...(hit.then ?? [])].map(find).find((el) => !!el) ?? null;
		if (!target) {
			document.querySelector<HTMLElement>('[data-page-title]')?.focus({ preventScroll: true });
			return;
		}
		const visible = (el: Element) => el.getClientRects().length > 0;
		// The control to land on: a field marked invalid in the same group (what the save bar
		// points at), else the chosen option, else the first control on screen that can be used (a
		// segmented control keeps a hidden phone-only <select>). A row whose control is dimmed
		// (Video sound while no account shows videos) gets the focus itself, and the flash.
		const group = target.closest('section') ?? target;
		const invalid = [...group.querySelectorAll<HTMLElement>('[aria-invalid="true"]')].find(visible);
		const usable = ':not([disabled]):not([aria-disabled="true"])';
		const control =
			invalid ??
			[
				...target.querySelectorAll<HTMLElement>(
					`[role=radio][aria-checked="true"]${usable}, [role=radio][tabindex="0"]${usable}`
				)
			].find(visible) ??
			[
				...target.querySelectorAll<HTMLElement>(
					['button', 'input', 'select', '[role=switch]', 'a[href]'].map((c) => c + usable).join()
				)
			].find(visible);
		// Centred in the space above the save bar, so the field (and its error) isn't under it.
		const row = invalid?.closest<HTMLElement>('[data-setting]') ?? target;
		const bar = document.querySelector('.if-savebar [class*="rounded-2xl"]');
		const room = bar ? bar.getBoundingClientRect().top : window.innerHeight;
		const box = row.getBoundingClientRect();
		jumping = true;
		window.scrollTo({
			top: Math.max(0, window.scrollY + box.top + box.height / 2 - room / 2),
			behavior: 'smooth'
		});
		setTimeout(() => (jumping = false), 900);
		// Keyboard and VoiceOver users land on it too; after a tap, on the row, so no focus ring
		// appears around a control nobody pointed at.
		if (control && !matchMedia('(pointer: coarse)').matches) control.focus({ preventScroll: true });
		else {
			target.tabIndex = -1;
			target.focus({ preventScroll: true });
		}
		target.classList.add('if-flash');
		setTimeout(() => target.classList.remove('if-flash'), 1100);
	}

	// Phone nav bar: becomes solid once the page's large title has scrolled under it.
	let scrolled = $state(false);
	let backWidth = $state(44);
	let viewportWidth = $state(390);
	// As iOS lays out a nav bar: the title is centred on the screen and never cut off; the back
	// button gets the room on either side of it. The parent's name while it fits there, else
	// "Back", else the chevron alone. Each width is measured from a hidden copy in the bar's font.
	let labelWidth = $state(0);
	let backWordWidth = $state(0);
	let titleWidth = $state(0);
	let labelMeasure: HTMLElement | undefined = $state();
	let backWordMeasure: HTMLElement | undefined = $state();
	let titleMeasure: HTMLElement | undefined = $state();
	// Read once per label and title (not observed: a resize observer here would chase the
	// button's own width changes in a loop).
	$effect(() => {
		void [backLabel, title, viewportWidth];
		const els = [labelMeasure, backWordMeasure, titleMeasure];
		if (els.some((el) => !el)) return;
		const frame = requestAnimationFrame(() => {
			[labelWidth, backWordWidth, titleWidth] = els.map((el) => el!.getBoundingClientRect().width);
		});
		return () => cancelAnimationFrame(frame);
	});
	// The bar's padding (8 each side), a gap before the title (8), and the button's chevron and
	// padding (34) around its words.
	let sideRoom = $derived((viewportWidth - 16 - titleWidth) / 2 - 8);
	let backText = $derived(
		labelWidth + 34 <= sideRoom ? backLabel : backWordWidth + 34 <= sideRoom ? 'Back' : ''
	);
	// An iPad's pane bar: the page has no large title under it, so it turns solid as soon as the
	// page scrolls.
	let paneScrolled = $state(false);
	$effect(() => {
		const onScroll = () => {
			scrolled = window.scrollY > 44;
			paneScrolled = window.scrollY > 0;
		};
		onScroll();
		window.addEventListener('scroll', onScroll, { passive: true });
		return () => window.removeEventListener('scroll', onScroll);
	});

	const preview = new AdminPreview();
	let liveScreens: number | null = $state(null);
	// The screens are asked every 30 seconds while this page is open and signed in (stopped on
	// Lock, on leaving, and on a 401). When they couldn't be asked, the status card says what it
	// knows without them instead of "Checking…" for ever; when the server itself didn't answer,
	// the card and the sidebar say so (even with nothing waiting to be saved), and it's asked
	// every 10 seconds until it's back.
	let screensUnknown = $state(false);
	let unreachable = $state(false);
	let screensPoll: Poller | null = null;
	async function askScreens(): Promise<PollResult> {
		let res;
		try {
			res = await adminApi.getScreens();
		} catch {
			res = null;
		}
		// Typed 200 or 401, but a proxy or a restart can answer anything.
		const status = (res?.status ?? 0) as number;
		if (status === 401) return 'stop';
		unreachable = !res || noAnswer(status);
		screensUnknown = status !== 200;
		if (res?.status === 200) {
			countLive(res.data);
			// Immich may have stopped, or come back, since the page opened.
			if (!document.hidden) void recheckLibraries(liveAccounts);
			// The server answers again: a save that couldn't reach it goes now.
			engine.retry();
		}
		return 'retry';
	}
	// A save that couldn't reach the server is sent again as soon as it answers: asked every
	// 5 seconds while the bar says so (cheaply: the status needs no password), and at once when
	// the browser comes back online or the page gets the focus.
	$effect(() => {
		if (!(saveFailed && engine.waitingForServer)) return;
		const waiting = whenBack(
			async () => {
				const res = await adminApi.getStatus().catch(() => null);
				return res?.status === 200;
			},
			() => {
				unreachable = false;
				engine.retry();
			},
			5_000
		);
		return () => waiting.stop();
	});
	/** Signing out (Lock): nothing of this page keeps asking the server afterwards. */
	function signOut() {
		screensPoll?.stop();
		onlogout();
	}
	let frameVersion = $state('');
	let passwordFromEnvironment = $state(false);

	function countLive(screens: ScreenDto[]) {
		liveScreens = screens.filter(
			(s) => Date.now() - new Date(s.lastSeenUtc!).getTime() < 3 * 60_000
		).length;
	}

	onMount(() => {
		const onHash = () => applyPlace();
		// Leaving (a reload, the tab closed, the app switched away on a phone): what's waiting is
		// saved at once, in a request that outlives the page. The browser asks first only when a
		// change would be lost (it can't be saved, or the server isn't answering). iOS Safari has
		// no beforeunload: pagehide and visibilitychange cover it.
		const onBeforeUnload = (e: BeforeUnloadEvent) => {
			if (!engine.leaving()) e.preventDefault();
		};
		const onHide = () => void engine.leaving();
		const onVisibility = () => {
			if (document.visibilityState === 'hidden') engine.leaving(false);
			else engine.retry();
		};
		const onBack = () => void engine.retry();
		// Back from the back-forward cache: a page that sent its changes as it was hidden saves
		// again as usual.
		const onShow = (e: PageTransitionEvent) => {
			if (e.persisted) engine.shown();
		};
		// ⌘S / Ctrl+S saves, as in any editor; ⌘F / Ctrl+F goes to the search field, as in
		// System Settings (on a phone there's no keyboard shortcut to honour).
		const onKey = (e: KeyboardEvent) => {
			if (!(e.metaKey || e.ctrlKey)) return;
			const key = e.key.toLowerCase();
			const edit = editShortcut(e, {
				typing: !!typingInPage(),
				ownRedo: fieldHasOwnRedo(document.activeElement),
				modal: modalInPage(),
				canUndo: engine.canUndo,
				canRedo: engine.canRedo
			});
			if (key === 's') {
				e.preventDefault();
				engine.flush();
			} else if (edit) {
				// ⌘Z steps back one save and ⇧⌘Z does it again, as in any Mac app (a text field
				// keeps its own); pressed during a save, each waits for it.
				e.preventDefault();
				if (edit === 'undo') undo();
				else {
					engine.dismiss();
					void engine.redo();
				}
			} else if (key === 'f' && !document.querySelector('[data-if-modal]')) {
				const field = [
					...document.querySelectorAll<HTMLInputElement>('input[aria-label="Search settings"]')
				].find((el) => el.getClientRects().length > 0);
				if (field) {
					e.preventDefault();
					field.focus();
					field.select();
				}
			}
		};
		// Where the keyboard is, so an undo can bring focus back to where a change came from.
		const onFocusIn = (e: FocusEvent) => e.target instanceof Element && keeper.focused(e.target);
		const onPress = (e: PointerEvent) => e.target instanceof Element && keeper.pressed(e.target);
		window.addEventListener('popstate', onHash);
		window.addEventListener('beforeunload', onBeforeUnload);
		window.addEventListener('pagehide', onHide);
		window.addEventListener('pageshow', onShow);
		document.addEventListener('visibilitychange', onVisibility);
		window.addEventListener('online', onBack);
		window.addEventListener('focus', onBack);
		window.addEventListener('keydown', onKey);
		document.addEventListener('focusin', onFocusIn);
		document.addEventListener('pointerdown', onPress, true);
		adminApi
			.getAdminInfo()
			.then((res) => {
				if (res.status !== 200) return;
				frameVersion = res.data.version ?? '';
				passwordFromEnvironment = !!res.data.passwordFromEnvironment;
			})
			.catch(() => {});
		screensPoll = poll(askScreens, () => (unreachable ? 10_000 : 30_000));
		return () => {
			screensPoll?.stop();
			window.removeEventListener('popstate', onHash);
			window.removeEventListener('beforeunload', onBeforeUnload);
			window.removeEventListener('pagehide', onHide);
			window.removeEventListener('pageshow', onShow);
			document.removeEventListener('visibilitychange', onVisibility);
			window.removeEventListener('online', onBack);
			window.removeEventListener('focus', onBack);
			window.removeEventListener('keydown', onKey);
			document.removeEventListener('focusin', onFocusIn);
			document.removeEventListener('pointerdown', onPress, true);
		};
	});

	// A save went through: the server is evidently there.
	$effect(() => {
		if (engine.savedAt) untrack(() => (unreachable = false));
	});
	// The sample of photos (the status card, Up next, the live preview): asked once the saved
	// accounts are known and one of them works, and again after each save, so it reflects the
	// new choice. Never while no account can show photos: the server would only answer that it
	// has none (a 502), and the status card already says why.
	let canPreview = $derived(!unreachable && previewable(frameAccounts(editor.saved)));
	$effect(() => {
		void engine.savedAt;
		if (canPreview) untrack(() => preview.load(4));
	});

	let savedSettings: ServerSettings = $derived(JSON.parse(editor.saved));

	// The status card's "Add Account" and "Fix" open the Add sheet, or the account's Server and
	// Key, on Photos (inside the account when there are several).
	let startNewAccount = $state(false);
	function addAccount() {
		startNewAccount = true;
		go('photos');
	}
	let editAccountIndex: number | null = $state(null);
	function editAccount(index: number) {
		go('photos');
		if ((editor.settings.Accounts?.length ?? 0) > 1) photosAccount = index;
		editAccountIndex = index;
	}
	// Accounts the frame can't read from: the status card says so, and Photos wears a badge.
	// Each account's library is loaded here, from an effect (never from a derived), whenever an
	// account's address or key is committed; the lookups below are reactive and read it.
	// The saved ones too: the status card speaks for those (see frameAccounts).
	$effect(() => {
		const accounts = [...(editor.settings.Accounts ?? []), ...frameAccounts(editor.saved)];
		for (const a of accounts) void [a.immichServerUrl, a.apiKey, a.apiKeyFile];
		untrack(() => loadLibraries(accounts, { prune: true }));
	});
	let broken = $derived(brokenAccounts(editor.settings.Accounts ?? []));
	// The status card: the frame as it is, from the saved settings.
	let liveAccounts = $derived(frameAccounts(editor.saved));
	let liveBroken = $derived(brokenAccounts(liveAccounts));
	function fixLive(savedIndex: number) {
		const i = pageIndexOf(liveAccounts, editor.settings.Accounts ?? [], savedIndex);
		if (i >= 0) editAccount(i);
		else go('photos');
	}

	function removeAccount(index: number) {
		// Back at the top of Photos, where the status card and the list are.
		window.scrollTo({ top: 0 });
		editor.settings.Accounts = (editor.settings.Accounts ?? []).filter((_, i) => i !== index);
		editor.version++;
	}

	/** Loads a settings file as unsaved changes; false when it matches what's saved. */
	function restoreFromFile(settings: ServerSettings): boolean {
		const saved = editor.saved;
		editor.load(settings);
		editor.saved = saved; // unsaved for a moment: autosave sends it, and Undo can take it back
		if (editor.dirty) engine.noteNext('Settings restored from the file');
		return editor.dirty;
	}

	// The toast: what was just saved, with Undo, for a few seconds (longer for a warning, and not
	// while the pointer or keyboard focus is on it). A failed save stays until it's retried.
	let accountNames = $derived(
		(editor.settings.Accounts ?? []).map((a, i) => accountLabel(a, i, peekLibrary(a)))
	);
	// The account whose own page is open (Photos with one account, or drilled into one). There a
	// message about it drops its name ("Grandma: …"), and one its fields already show isn't
	// repeated in a toast.
	let openAccount = $derived.by(() => {
		if (page !== 'photos') return null;
		const count = editor.settings.Accounts?.length ?? 0;
		const i = photosAccount ?? (count === 1 ? 0 : null);
		return i !== null && i < count ? i : null;
	});
	function ownWords(text: string): string | null {
		const name = openAccount === null ? null : accountNames[openAccount];
		const prefix = [`${name}: `, `${name}’s `].find((p) => text.startsWith(p));
		if (!name || !prefix) return null;
		const rest = text.slice(prefix.length);
		return rest.charAt(0).toUpperCase() + rest.slice(1);
	}
	const local = (text: string) => ownWords(text) ?? text;
	// A refused save about the open account's key file: said at that field (account-detail).
	let savedAccounts = $derived(
		((JSON.parse(editor.saved) as ServerSettings).Accounts ?? []) as ServerAccountSettings[]
	);
	let accountSaveError = $derived(engine.error ? ownWords(engine.error) : null);
	let toast = $derived.by(() => {
		const t = engine.toast;
		if (!t) return null;
		const own = ownWords(t.text);
		if (own !== null && openAccount !== null) {
			// The account's page shows its connection (checked as the address or key is committed)
			// at the fields themselves.
			// Its key row says how a new key went (Checking…, then Saved or Not Accepted): a toast
			// saying "API key replaced" there could contradict it, and has no Undo to offer.
			const keyWords = /^(API key replaced|Key file saved|Server address and API key changed)$/;
			if (t.tone === 'warn')
				return t.plain && !keyWords.test(local(t.plain))
					? { ...t, tone: undefined, text: local(t.plain) }
					: null;
			if (!t.tone && keyWords.test(own)) return null;
		}
		return own === null ? t : { ...t, text: own };
	});
	let toastHeld = $state(false);
	$effect(() => {
		const t = engine.toast;
		if (!t || toastHeld) return;
		const timer = setTimeout(() => engine.dismiss(), toastMs(t, engine.undoDepth));
		return () => clearTimeout(timer);
	});
	// A new edit replaces the last confirmation (its Undo would undo the wrong thing mid-edit).
	$effect(() => {
		if (editor.dirty) untrack(() => engine.dismiss());
	});
	// The bar only appears while a change can't be saved: it says why and offers Revert (or, when
	// the settings changed somewhere else and the alert was cancelled, Reload and Keep Mine).

	// When the bar first appears, the focused control must not end up under it: scroll it up.
	$effect(() => {
		if (!barVisible) return;
		const timer = setTimeout(() => {
			const el = document.activeElement as HTMLElement | null;
			const bar = document.querySelector('.if-savebar [class*="rounded-2xl"]');
			if (!el || el === document.body || !bar || bar.contains(el)) return;
			const covered = el.getBoundingClientRect().bottom - (bar.getBoundingClientRect().top - 12);
			if (covered > 0) window.scrollBy({ top: covered, behavior: 'smooth' });
		}, 250);
		return () => clearTimeout(timer);
	});
	// While the bar floats over the bottom of the page, keyboard focus must not land under it
	// (WCAG 2.4.11): scrolling keeps a bar's height clear, and a control tabbed to behind it is
	// scrolled up into view.
	$effect(() => {
		if (!barVisible) return;
		const onFocus = (e: FocusEvent) => {
			const target = e.target as HTMLElement | null;
			const bar = document.querySelector('.if-savebar [class*="rounded-2xl"]');
			// Only the page itself: focus in an alert or sheet must not scroll the page behind it.
			if (jumping || !target?.getBoundingClientRect || !bar || bar.contains(target)) return;
			if (!target.closest('.if-shell')) return;
			const overlap =
				target.getBoundingClientRect().bottom - (bar.getBoundingClientRect().top - 12);
			if (overlap > 0) window.scrollBy({ top: overlap });
		};
		document.addEventListener('focusin', onFocus);
		return () => document.removeEventListener('focusin', onFocus);
	});
	// What keeps Save off: the editor's problems, then any custom pattern that can't be read, each
	// a link to its row (under Clock & Captions; the switch that shows it when it's hidden).
	const patternRows: Record<string, [string, string, string]> = {
		clockFormat: ['time format', 'Time format', 'Clock'],
		clockDateFormat: ['date format', 'Date format', 'Clock'],
		photoDateFormat: ['date taken format', 'Date taken', 'Date taken']
	};
	let barProblems = $derived([
		...editor.problems,
		...[...invalidFormats].map((key) => {
			const [what, title, parent] = patternRows[key] ?? ['custom', key, key];
			return {
				text: `The ${what} pattern can’t be read: fix it to save.`,
				at: { page: 'look', title, sub: 'captions' as const, then: [parent] }
			};
		})
	]);
	let paused = $derived(engine.conflict === 'paused');
	// A save that failed or was refused: said in the bar on every page (the open account's own
	// page included, where the field says it too), with Revert, and Try Again when it may work.
	let saveFailed = $derived(!paused && barProblems.length === 0 && !!engine.error);
	let barVisible = $derived(editor.dirty && (barProblems.length > 0 || paused || saveFailed));
	// Revert puts focus back on the setting the bar came up about.
	$effect.pre(() => keeper.barShown(barVisible));
	// The bar and the toast grow with their words (a server's message wraps to three lines on a
	// small phone), so the page keeps their measured height clear rather than a guess: <main>'s
	// bottom padding, and scrolling to a control, leave room for whichever is up.
	let barHeight = $state(0);
	let toastHeight = $state(0);
	let inset = $derived(bottomInset({ bar: barVisible, barHeight, toast: !!toast, toastHeight }));
	// When the room goes, the page eases down into it while the bar or toast slides away, rather
	// than jumping (a taller bar takes a little longer); it grows at once, so a toast arriving
	// never covers the last row.
	let shrinkMs = $state(0);
	let lastInset = 0;
	$effect.pre(() => {
		shrinkMs = easeDownMs(lastInset, inset);
		lastInset = inset;
	});
	$effect(() => {
		const root = document.documentElement;
		root.style.scrollPaddingBottom = inset ? `${inset}px` : '';
		return () => (root.style.scrollPaddingBottom = '');
	});
	// ImmichFrame didn't answer: the change waits and goes once it's back (nothing to fix).
	let waiting = $derived(saveFailed && engine.waitingForServer);
	let barTitle = $derived(
		waiting
			? waitingWords(editor.changeCount).title
			: editor.changeCount > 1
				? `${editor.changeCount} changes not saved`
				: 'Not saved'
	);
	let barText = $derived(
		paused
			? 'These settings were changed somewhere else.'
			: barProblems.length
				? local(barProblems[0].text)
				: waiting
					? waitingWords(editor.changeCount).text
					: local(engine.error)
	);
	// The setting that can't be saved, named briefly with where to fix it, when the setting says
	// why itself (in red at its row, or a refused key file at its field); otherwise the bar says
	// the whole sentence (a value from the settings file, the server couldn't be reached).
	let barSubject = $derived.by(() => {
		if (paused) return null;
		if (barProblems.length) {
			const first = barProblems[0];
			const name = problemSubject(first);
			return first.at && name ? { text: local(name), at: first.at } : null;
		}
		if (!saveFailed) return null;
		const about = errorSubject(engine.error, accountNames);
		return about ? { text: local(about.text), at: about.at } : null;
	});
	// What VoiceOver reads: one live region that's always there (a region added along with its
	// text is often not read), emptied first so the same words twice are read twice.
	let spoken = $state('');
	// Keyed on what is said, not on the toast object: the derived toast is a new object whenever
	// anything it reads changes (another account's name, the page opened), which would read the
	// same words again. Only a toast on screen is read: while the bar shows, the bar speaks.
	let toastSaid = $derived(
		toast && !barVisible ? `${toast.id}\n${toastSpoken(toast, engine.undoDepth)}` : ''
	);
	$effect(() => {
		const said = toastSaid;
		if (!said) return;
		const text = said.slice(said.indexOf('\n') + 1);
		untrack(() => (spoken = ''));
		const frame = requestAnimationFrame(() => (spoken = text));
		return () => cancelAnimationFrame(frame);
	});
	// The bar's message, from regions always in the page (the account's own page included, where
	// the bar can come up with the first refusal): read once each time the message itself changes,
	// not when the same save is refused again, not when only the count of changes moves, and not
	// when moving to another page words it differently. A failed save is an alert; a problem to
	// fix (or the paused conflict, or a change waiting for ImmichFrame to answer) is polite.
	// Emptied when the bar goes: nothing stale is left.
	let barSpoken = $state('');
	let barSpokenAlert = $state('');
	let barSaid = $derived(
		!barVisible
			? ''
			: paused
				? 'paused'
				: barProblems.length
					? `problem\n${barProblems[0].text}`
					: waiting
						? 'waiting'
						: `failed\n${engine.error}`
	);
	$effect(() => {
		const said = barSaid;
		untrack(() => {
			barSpoken = '';
			barSpokenAlert = '';
		});
		if (!said) return;
		const text = untrack(() => `${barTitle}. ${barText}`);
		const frame = requestAnimationFrame(() => {
			if (said.startsWith('failed')) barSpokenAlert = text;
			else barSpoken = text;
		});
		return () => cancelAnimationFrame(frame);
	});

	let statusText = $derived(sidebarStatus(liveScreens, unreachable));
	// Photos' list on a computer opens with the status card, which says how many screens are
	// online: the sidebar's small print then doesn't say it a second time.
	let statusCard = $derived(
		page === 'photos' && photosAccount === null && (editor.settings.Accounts ?? []).length > 0
	);
</script>

{#snippet badge(n: number)}
	<!-- Red count, as System Settings marks Software Update: read out as part of the row. -->
	<span
		class="mr-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#ff3b30] px-1.5 text-[0.75rem] split:text-[12px] font-semibold text-white tabular-nums"
		><span class="sr-only">, </span>{n}<span class="sr-only">
			{n === 1 ? 'account needs attention' : 'accounts need attention'}</span
		></span
	>
{/snippet}

{#snippet tile(p: (typeof pages)[number], size = 26)}
	<span
		class="flex shrink-0 items-center justify-center rounded-[7px] text-white shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.12)]"
		style="background:{p.tile};width:{size}px;height:{size}px"
	>
		<Glyph name={p.glyph} size={Math.round(size * 0.62)} stroke={2} />
	</span>
{/snippet}

<svelte:window bind:innerWidth={viewportWidth} />

<div class="if-shell min-h-dvh overflow-x-clip">
	<!-- Phone: the root list, then each page pushed with a back button. On a page this wrapper
	     holds only the nav bar, so it is what sticks (a sticky child of a box its own height
	     scrolled away with it). -->
	{#if hashPage !== null}
		<div class="sticky top-0 z-30 split:hidden">
			<!-- Transparent at the top; the small title, material and hairline fade in once the
			     large title scrolls under the bar, as in iOS. -->
			<!-- The title is centred on the screen, as in iOS, and never cut off: the back button
			     gives way to it (see backText). -->
			<header
				class="sticky top-0 z-30 flex min-h-11 items-center border-b px-2 transition-[background-color,border-color] duration-200 {scrolled
					? 'border-sep bg-[rgb(249_249_249/0.92)] backdrop-blur-[20px] backdrop-saturate-[180%] dark:bg-[rgb(22_22_22/0.92)]'
					: 'border-transparent'}"
			>
				<button
					type="button"
					bind:clientWidth={backWidth}
					class="relative z-10 flex min-h-11 min-w-11 shrink-0 items-center gap-0.5 rounded-md px-1 text-[1.0625rem] split:text-[17px] whitespace-nowrap text-primary"
					aria-label="Back to {backLabel}"
					onclick={back}
				>
					<Glyph name="chevronLeft" size={22} stroke={2.2} />
					<!-- The parent's name, as iOS does; "Back", or the chevron alone, when the centred
					     title leaves too little room. -->
					{#if backText}<span>{backText}</span>{/if}
				</button>
				<span
					bind:this={labelMeasure}
					class="pointer-events-none invisible absolute text-[1.0625rem] split:text-[17px] whitespace-nowrap"
					aria-hidden="true">{backLabel}</span
				>
				<span
					bind:this={backWordMeasure}
					class="pointer-events-none invisible absolute text-[1.0625rem] split:text-[17px] whitespace-nowrap"
					aria-hidden="true">Back</span
				>
				<span
					bind:this={titleMeasure}
					class="pointer-events-none invisible absolute text-[1.0625rem] split:text-[17px] font-semibold whitespace-nowrap"
					aria-hidden="true">{title}</span
				>
				<!-- A title longer than the room beside the chevron wraps rather than being cut off. -->
				<span
					class="pointer-events-none absolute left-1/2 -translate-x-1/2 text-center text-[1.0625rem] split:text-[17px] leading-tight font-semibold text-balance transition-opacity duration-200 {scrolled
						? 'opacity-100'
						: 'opacity-0'}"
					style="width: max-content; max-width: calc(100% - {2 * backWidth + 16}px)"
					aria-hidden={!scrolled}>{title}</span
				>
			</header>
		</div>
	{/if}

	<div class="flex">
		<!-- Desktop sidebar: its own surface, flush left. Brand, search, sections; status and
		     actions at the bottom. -->
		<div
			class="bg-sidebar border-sep hidden w-60 shrink-0 border-r backdrop-blur-xl split:block ipad:w-[320px]"
		>
			<!-- It scrolls on its own when the window is shorter than its rows, so every section, Open
			     Frame and Lock stay in reach. -->
			<!-- As in System Settings, only the list scrolls: the search field stays at the top and
			     the window actions at the bottom. In a window too short for a few rows between them,
			     the sidebar itself scrolls. -->
			<aside
				class="sticky top-0 flex h-dvh flex-col gap-4 overflow-y-auto overscroll-contain px-2.5 pt-5 pb-4"
			>
				<div class="flex flex-1 flex-col">
					<div class="mb-4 flex items-center gap-2.5 px-2 ipad:hidden">
						<img src="/logo.svg" alt="" class="h-7 w-7" />
						<span class="text-[0.9375rem] split:text-[15px] font-semibold tracking-tight"
							>ImmichFrame</span
						>
					</div>
					<!-- A touch iPad: the app's large title heads the sidebar, as in iPadOS Settings. -->
					<p
						class="mt-6 mb-3 hidden px-2 text-[34px] leading-tight font-bold tracking-[-0.025em] ipad:block"
					>
						ImmichFrame
					</p>
					<SettingsSearch
						onpick={jumpTo}
						general={editor.settings.General ?? {}}
						accounts={accountNames}
						bind:searching={sidebarSearching}
					/>
					{#if !sidebarSearching}
						<nav
							class="mt-3 flex min-h-[88px] flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain [contain:size]"
							aria-label="Sections"
						>
							{#each pages as p (p.id)}
								{@const selected = page === p.id}
								<a
									href="#{p.id}"
									class="flex items-center gap-2.5 rounded-[6px] px-2 py-[5px] text-[0.875rem] split:text-[15px] ipad:min-h-11 ipad:rounded-[10px] {selected
										? sidebarSelected
										: `hover:bg-black/5 dark:hover:bg-white/10 ${sidebarRing}`}"
									aria-current={selected ? 'page' : undefined}
									id="sidebar-{p.id}"
									tabindex={selected ? 0 : -1}
									onkeydown={sidebarKey}
									onclick={(e) => {
										e.preventDefault();
										go(p.id);
									}}
								>
									{@render tile(p, 24)}
									<span class="flex-1">{p.title}</span>
									{#if p.id === 'photos' && liveBroken.length}
										{@render badge(liveBroken.length)}
									{/if}
								</a>
							{/each}
						</nav>
					{/if}
				</div>
				<!-- Window actions as sidebar items; status and version as small print. -->
				<div class="flex flex-col gap-0.5">
					<a
						href={resolve('/')}
						target="_blank"
						class="flex items-center gap-2.5 rounded-[6px] px-2 py-[5px] text-[0.875rem] split:text-[15px] hover:bg-black/5 ipad:min-h-11 ipad:rounded-[10px] dark:hover:bg-white/10 {sidebarRing}"
					>
						<span class="text-label-2 flex w-6 justify-center"
							><Glyph name="externalLink" size={16} /></span
						>
						Open Frame
					</a>
					<button
						type="button"
						class="flex items-center gap-2.5 rounded-[6px] px-2 py-[5px] text-left text-[0.875rem] split:text-[15px] hover:bg-black/5 ipad:min-h-11 ipad:rounded-[10px] dark:hover:bg-white/10 {sidebarRing}"
						onclick={lock}
					>
						<span class="text-label-2 flex w-6 justify-center"><Glyph name="lock" size={16} /></span
						>
						Lock
					</button>
					<!-- Status as small print, like the version: Screens in the list above has the details. -->
					<div class="mt-2 px-2 text-[0.75rem] split:text-[12px] leading-relaxed {sidebarLabel}">
						<!-- Both lines keep their room before they're known: Open Frame and Lock never move. -->
						<p class="flex min-h-[1lh] items-center gap-1.5">
							{#if statusText && !statusCard}
								<span
									class="h-1.5 w-1.5 rounded-full {unreachable
										? 'bg-[#ff3b30]'
										: liveScreens
											? 'bg-[#30d158]'
											: 'bg-[#8e8e93]'}"
								></span>
								{statusText}
							{/if}
						</p>
						<p class="min-h-[1lh]">{frameVersion ? `ImmichFrame ${frameVersion}` : ''}</p>
					</div>
				</div>
			</aside>
		</div>

		<!-- One main landmark: on a phone's top level it holds the list of pages (iOS Settings'
		     root); on a computer, and on a phone's pages, the page itself. -->
		<!-- Its sides: a Mac's window margins; an iPad's 20 pt, as iPadOS gives a detail pane. -->
		<!-- Its bottom padding clears the bar or toast at its measured height (--if-savebar-h);
		     with neither, a little room below the last group, as in iOS Settings. -->
		<main
			class="relative min-w-0 flex-1 pb-[max(calc(2.5rem_+_env(safe-area-inset-bottom)),var(--if-savebar-h))] split:px-10 split:pt-10 ipad:px-[20px] {hashPage ===
			null
				? ''
				: 'px-4 pt-4'} {shrinkMs
				? 'transition-[padding-bottom] ease-[cubic-bezier(0.37,0,0.63,1)]'
				: ''}"
			style:--if-savebar-h="{inset}px"
			style:transition-duration={shrinkMs ? `${shrinkMs}ms` : null}
		>
			{#if hashPage === null}
				<div class="px-4 pt-10 split:hidden" in:fade={{ duration: 150 }}>
					<LargeTitle title="ImmichFrame" collapsed={phoneSearchEngaged} />
					<SettingsSearch
						onpick={jumpTo}
						general={editor.settings.General ?? {}}
						accounts={accountNames}
						variant="list"
						bind:searching={phoneSearching}
						bind:query={phoneQuery}
						bind:engaged={phoneSearchEngaged}
					/>
					{#if !phoneSearching}
						<div class="mt-5">
							<FrameStatus
								broken={liveBroken}
								accounts={liveAccounts}
								{liveScreens}
								{screensUnknown}
								{unreachable}
								{preview}
								onfix={fixLive}
								onaddaccount={addAccount}
								onaddscreen={() => go('screens')}
							/>
						</div>
						<nav class="bg-group rounded-group mt-6 px-4" aria-label="Sections">
							{#each pages as p (p.id)}
								<!-- iOS insets the separator to where the text starts, not under the icon. -->
								<a
									href="#{p.id}"
									id="nav-{p.id}"
									class="group flex min-h-11 items-center gap-3"
									onclick={(e) => {
										e.preventDefault();
										go(p.id);
									}}
								>
									{@render tile(p, 29)}
									<span
										class="border-sep flex min-h-11 flex-1 items-center border-t py-2 group-first:border-t-0"
									>
										<span class="flex-1 text-[1.0625rem] split:text-[17px] mac:text-[13px]"
											>{p.title}</span
										>
										{#if p.id === 'photos' && liveBroken.length}
											{@render badge(liveBroken.length)}
										{/if}
										<Glyph name="chevronRight" size={16} class="text-label-3" />
									</span>
								</a>
							{/each}
						</nav>
						<div class="bg-group rounded-group mt-6 px-4">
							<a
								href={resolve('/')}
								target="_blank"
								class="flex min-h-11 items-center justify-between py-2 text-[1.0625rem] split:text-[17px] mac:text-[13px] text-primary"
							>
								Open Frame <Glyph name="externalLink" size={16} />
							</a>
							<button
								type="button"
								class="border-sep flex min-h-11 w-full items-center justify-between border-t py-2 text-left text-[1.0625rem] split:text-[17px] mac:text-[13px] text-primary"
								onclick={lock}
							>
								Lock <Glyph name="lock" size={16} />
							</button>
						</div>
						<!-- The version only: the status card above already says how many screens are online. -->
						<p class="text-label-2 mt-3 px-4 text-[0.8125rem] split:text-[13px] mac:text-[13px]">
							{frameVersion ? `ImmichFrame ${frameVersion}` : ''}
						</p>
					{/if}
				</div>
			{/if}
			<div class={hashPage === null ? 'hidden split:block' : ''}>
				<!-- A Mac: the pane's title in a toolbar with back and forward, as System Settings has it
			     (the large title stays for phones and touch iPads). -->
				<div
					class="if-mac-only sticky top-0 z-20 -mx-10 -mt-10 mb-6 h-[52px] items-center gap-1 border-b px-5 transition-[background-color,border-color] {scrolled
						? 'border-sep bg-[rgb(245_245_247/0.85)] backdrop-blur-[20px] dark:bg-[rgb(30_30_30/0.85)]'
						: 'border-transparent'}"
				>
					<button
						type="button"
						class="flex h-7 w-7 items-center justify-center rounded-md text-[#6e6e73] hover:bg-black/5 disabled:opacity-30 dark:text-[#a1a1a6] dark:hover:bg-white/10"
						aria-label={drill ? `Back to ${drill.back}` : 'Back'}
						disabled={!drill && histDepth <= 0}
						onclick={() => {
							if (route.state.immichFrameAdmin) {
								forwardSteps++;
								histDepth--;
								history.back();
							} else back();
						}}><Glyph name="chevronLeft" size={18} stroke={2.2} /></button
					>
					<button
						type="button"
						class="flex h-7 w-7 items-center justify-center rounded-md text-[#6e6e73] hover:bg-black/5 disabled:opacity-30 dark:text-[#a1a1a6] dark:hover:bg-white/10"
						aria-label="Forward"
						disabled={forwardSteps <= 0}
						onclick={() => {
							forwardSteps--;
							histDepth++;
							history.forward();
						}}><Glyph name="chevronRight" size={18} stroke={2.2} /></button
					>
					<span
						class="ml-2 truncate text-[0.9375rem] split:text-[15px] font-semibold"
						aria-hidden="true">{title}</span
					>
				</div>
				<PaneBar {title} back={drill?.back} scrolled={paneScrolled} onback={back} />
				<div class="mx-auto max-w-[44rem]">
					{#key page}
						<div in:fly={{ y: 6, duration: 220, easing: cubicOut }}>
							<h1
								data-page-title
								tabindex="-1"
								class="text-[2.125rem] leading-tight font-bold tracking-[-0.02em] [overflow-wrap:anywhere] outline-none split:text-[34px] split:tracking-[-0.025em]"
							>
								{title}
							</h1>
							<!-- No subtitle under the title, as in System Settings and iOS Settings. -->
							<div class="mb-7"></div>

							<div class="flex flex-col gap-7">
								{#if page === 'photos'}
									{#if statusCard}
										<FrameStatus
											accountsBelow
											broken={liveBroken}
											accounts={liveAccounts}
											{liveScreens}
											{screensUnknown}
											{unreachable}
											{preview}
											onfix={fixLive}
											onaddaccount={addAccount}
											onaddscreen={() => go('screens')}
										/>
									{/if}
									{#key editor.version}
										<PagePhotos
											settings={editor.settings}
											version={editor.version}
											onaddaccount={(account) =>
												(editor.settings.Accounts = [...(editor.settings.Accounts ?? []), account])}
											onremoveaccount={removeAccount}
											saveError={accountSaveError}
											changeRefused={!!engine.error && !engine.errorRetry}
											{savedAccounts}
											oneditaccount={(i, patch) => {
												const account = editor.settings.Accounts?.[i];
												if (account) Object.assign(account, patch);
											}}
											bind:selected={photosAccount}
											startNew={startNewAccount}
											onstartednew={() => (startNewAccount = false)}
											openIndex={editAccountIndex}
											onopened={() => (editAccountIndex = null)}
										/>
									{/key}
									{#if photosAccount === null && broken.length < (editor.settings.Accounts ?? []).length}<UpNext
											{preview}
											unavailable={canPreview
												? null
												: unreachable
													? 'No sample while ImmichFrame isn’t responding.'
													: 'No sample until an account connects.'}
										/>{/if}
								{:else if page === 'look'}
									<div class="flex flex-col gap-7">
										<!-- The preview, as wide as the groups under it on every Look screen; none on
										     Weather while it's off. -->
										{#if !(lookWeather && !editor.settings.General?.weatherApiKey)}
											<LivePreview general={editor.settings.General ?? {}} {preview} />
										{/if}
										<div class="flex min-w-0 flex-col gap-7">
											{#key editor.version}
												<PageLook
													bind:general={
														() => editor.settings.General ?? (editor.settings.General = {}),
														(general) => (editor.settings.General = general)
													}
													accounts={editor.settings.Accounts ?? []}
													bind:captions={lookCaptions}
													bind:weather={lookWeather}
													onweatheroff={() => engine.noteNext('Weather turned off')}
												/>
											{/key}
										</div>
									</div>
								{:else if page === 'screens'}
									<PageScreens
										secret={savedSettings.General?.authenticationSecret}
										ongotoaccess={() => go('security')}
										onscreens={countLive}
									/>
								{:else if page === 'security'}
									{#key editor.version}
										<PageSecurity settings={editor.settings} {passwordFromEnvironment} />
									{/key}
								{:else if page === 'advanced'}
									{#key editor.version}
										<PageAdvanced settings={editor.settings} />
									{/key}
								{:else}
									<RecentActivity
										refreshKey={engine.savedAt}
										dirty={editor.dirty}
										accounts={editor.settings.Accounts ?? []}
										onrestored={async (when) => {
											const before = editor.saved;
											await onreload();
											engine.restored(before, restoredToast(when));
										}}
									/>
									<SettingsBackup
										saved={savedSettings}
										onrestore={restoreFromFile}
										unsaved={editor.dirty ? editor.changeCount : 0}
									/>
								{/if}
							</div>
						</div>
					{/key}
				</div>
			</div>
		</main>
	</div>
	<!-- The save bar floats over the content column, in translucent material. It sits outside
	     the column so it also shows over the phone's root list, where the column is hidden. -->
	<!-- Only while a change can't be saved: why (a link to the setting), and Revert. -->
	{#if barVisible}
		<div
			class="if-savebar pointer-events-none fixed inset-x-0 bottom-0 z-40"
			transition:fly={{ y: 16, duration: 200 }}
			bind:offsetHeight={barHeight}
		>
			<div class="if-savebar-fade p-4 split:ml-[15rem] ipad:ml-[320px]">
				<!-- Opaque, unlike the toast: it always says what's wrong in red, and the page's own
				     text showing faintly through would blur those words. -->
				<div
					class="pointer-events-auto mx-auto flex max-w-[44rem] flex-wrap items-center justify-between gap-3 rounded-2xl if-material bg-white px-4 py-3 shadow-[0_8px_24px_rgb(0_0_0/0.12),0_0_0_0.5px_rgb(0_0_0/0.1)] dark:bg-[rgb(30_30_30)] dark:shadow-[0_8px_24px_rgb(0_0_0/0.4),0_0_0_0.5px_rgb(255_255_255/0.12)]"
					role="region"
					aria-label="Change not saved"
				>
					<!-- On a phone the paused bar's words (and a server's message) take the whole width,
					     its buttons a row below. -->
					<div
						class="min-w-0 flex-1 {(paused || saveFailed) && !barSubject
							? 'max-split:basis-full'
							: ''}"
					>
						<!-- Edits made since (they wait with it, and Revert takes them too) are counted. -->
						{#if barSubject}
							<!-- What can't be saved, by name, as a link to it: the setting itself says why, in
							     red, so the bar doesn't say it a second time. The other edits waiting are
							     counted after it, apart. -->
							<p class="text-[0.8125rem] split:text-[13px] [overflow-wrap:anywhere]">
								<span class="font-semibold">Not saved:</span>
								<button
									type="button"
									class="-mx-1 -my-0.5 inline-flex items-center gap-0.5 rounded-[5px] px-1 py-0.5 text-left focus-visible:-outline-offset-3! underline-offset-2 hover:underline"
									title={barText}
									onclick={() => {
										const at = barSubject!.at;
										jumpTo({ ...at, pageTitle: at.page });
									}}>{barSubject.text}<Glyph name="chevronRight" size={12} stroke={2.4} /></button
								>{#if othersWaiting(editor.changeCount)}<span class="text-label-2"
										>{othersWaiting(editor.changeCount)}</span
									>{/if}
							</p>
						{:else}
							<p class="text-[0.8125rem] split:text-[13px] font-semibold">{barTitle}</p>
							{#if !paused && barProblems[0]?.at}
								<!-- Said nowhere else (a value from the settings file): the whole sentence, still
								     a link to the row it's about. -->
								<button
									type="button"
									class="text-label-2 -mx-1 rounded-[5px] px-1 text-left text-[0.8125rem] split:text-[13px] [overflow-wrap:anywhere] underline-offset-2 hover:underline"
									onclick={() => {
										const at = barProblems[0].at!;
										jumpTo({ ...at, pageTitle: at.page });
									}}>{barText}</button
								>
							{:else}
								<!-- Red only for a refusal said nowhere else: waiting for ImmichFrame, or settings
								     changed somewhere else, isn’t an error to fix. -->
								<p
									class="text-[0.8125rem] split:text-[13px] [overflow-wrap:anywhere] {saveFailed &&
									!waiting
										? 'text-[#d70015] dark:text-[#ff6961]'
										: 'text-label-2'}"
								>
									{barText}
								</p>
							{/if}
						{/if}
					</div>
					{#if paused}
						<span class="flex gap-2 max-split:w-full max-split:justify-end">
							<Btn
								variant="outline"
								color="secondary"
								size="small"
								disabled={engine.saving}
								class="if-hit"
								onclick={onreloadtheirs}
							>
								Reload
							</Btn>
							<Btn
								variant="outline"
								color="secondary"
								size="small"
								disabled={engine.saving}
								class="if-hit"
								onclick={() => engine.keepMine()}
							>
								Keep Mine
							</Btn>
						</span>
					{:else}
						<span
							class="flex gap-2 {saveFailed && !barSubject
								? 'max-split:w-full max-split:justify-end'
								: ''}"
						>
							{#if waiting}
								<!-- It goes by itself once ImmichFrame answers: trying now is secondary. -->
								<button
									type="button"
									class="if-hit px-2 text-[13px] text-primary disabled:opacity-40"
									disabled={engine.saving}
									title="Try Again (⌘S)"
									onclick={() => engine.flush()}>Try Again</button
								>
							{:else if saveFailed && engine.errorRetry}
								<Btn
									variant="outline"
									color="secondary"
									size="small"
									disabled={engine.saving}
									class="if-hit"
									title="Try Again (⌘S)"
									onclick={() => engine.flush()}
								>
									Try Again
								</Btn>
							{/if}
							<Btn
								variant="outline"
								color="secondary"
								size="small"
								disabled={engine.saving}
								class="if-hit"
								onclick={revert}
							>
								Revert
							</Btn>
						</span>
					{/if}
				</div>
			</div>
		</div>
	{/if}

	<!-- What was just saved, with Undo: a small pill at the bottom, over the content column. -->
	{#if toast && !barVisible}
		<!-- A warning or anything long is a rounded banner; on a phone its words get the
		     whole width and its buttons a row of their own, so nothing is cut off. -->
		{@const banner = !!toast.tone || toast.text.length > 40}
		{#key toast.id}
			<div
				class="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))] split:ml-[15rem] ipad:ml-[320px]"
				transition:fly|global={{ y: 12, duration: 200 }}
				bind:offsetHeight={toastHeight}
			>
				<div
					class="if-savebar-toast pointer-events-auto flex max-w-[min(36rem,100%)] items-center gap-3 if-material bg-white/97 py-2 pr-2 pl-4 shadow-[0_8px_24px_rgb(0_0_0/0.14),0_0_0_0.5px_rgb(0_0_0/0.1)] backdrop-blur-[20px] backdrop-saturate-[180%] dark:bg-[rgb(44_44_46/0.97)] dark:shadow-[0_8px_24px_rgb(0_0_0/0.4),0_0_0_0.5px_rgb(255_255_255/0.12)] {banner
						? 'rounded-2xl max-split:flex-wrap max-split:gap-y-1 max-split:pr-3'
						: 'rounded-full'}"
					role="group"
					aria-label="Notification"
					onpointerenter={() => (toastHeld = true)}
					onpointerleave={() => (toastHeld = false)}
					onfocusin={() => (toastHeld = true)}
					onfocusout={() => (toastHeld = false)}
				>
					<span class="shrink-0 {toast.tone === 'warn' ? 'text-[#ff9f0a]' : 'text-[#30d158]'}">
						<Glyph name={toast.tone ? 'triangleAlert' : 'circleCheck'} size={17} stroke={2} />
					</span>
					<p
						class="min-w-0 flex-1 py-1 text-[0.875rem] split:text-[15px] [overflow-wrap:anywhere] {banner
							? 'split:line-clamp-3 max-split:basis-[calc(100%-2.5rem)]'
							: 'line-clamp-3'}"
						title={toast.text}
					>
						{toast.text}
					</p>
					<span
						class="flex shrink-0 items-center gap-1 {banner
							? 'max-split:ml-auto max-split:w-full max-split:justify-end'
							: ''}"
					>
						{#if offersUndo(toast, engine.undoDepth)}
							<button
								type="button"
								class="if-hit shrink-0 rounded-full px-3 py-1 text-[0.875rem] split:text-[15px] font-semibold text-primary hover:bg-primary/10"
								title="Undo (⌘Z)"
								onclick={undoFromToast}>Undo</button
							>
						{:else}
							<span class="w-2"></span>
						{/if}
					</span>
				</div>
			</div>
		{/key}
	{/if}
	<!-- What the toasts and the bar say, for VoiceOver: always in the page, so each new message
	     is read. -->
	<p class="sr-only" role="status" aria-live="polite">{spoken}</p>
	<p class="sr-only" role="status" aria-live="polite">{barSpoken}</p>
	<p class="sr-only" role="alert" aria-live="assertive">{barSpokenAlert}</p>
</div>

{#if alert}
	<AlertDialog title={alert.title} message={alert.message} buttons={alert.buttons} />
{/if}
