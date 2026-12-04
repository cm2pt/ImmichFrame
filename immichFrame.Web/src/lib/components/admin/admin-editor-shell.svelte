<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import { fade, fly, slide } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import type { ScreenDto, ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
	import * as adminApi from '$lib/services/admin';
	import Btn from './btn.svelte';
	import Glyph from './glyph.svelte';
	import type { GlyphName } from './glyphs';
	import { invalidFormats } from './format-presets';
	import type { AdminEditor } from './admin-editor.svelte';
	import { accountLabel, libraryFor, peekLibrary } from './admin-library.svelte';
	import { describeUnsavedChanges } from './admin-history';
	import { AdminPreview } from './admin-preview.svelte';
	import LivePreview from './live-preview.svelte';
	import PageSecurity from './page-security.svelte';
	import PageAdvanced from './page-advanced.svelte';
	import FrameStatus, { brokenAccounts } from './frame-status.svelte';
	import PageLook from './page-look.svelte';
	import PagePhotos from './page-photos.svelte';
	import PageScreens from './page-screens.svelte';
	import RecentActivity from './recent-activity.svelte';
	import SettingsBackup from './settings-backup.svelte';
	import UpNext from './up-next.svelte';
	import SettingsSearch, { type SearchHit } from './settings-search.svelte';
	import AlertDialog, { type AlertButton } from './alert-dialog.svelte';

	interface Props {
		editor: AdminEditor;
		saving: boolean;
		saveError: string;
		saveWarnings: string[];
		savedAt: number;
		/** Saves the edits; says how it went. */
		onsave: () => Promise<'saved' | 'invalid' | 'conflict' | 'signed-out' | 'failed'>;
		/** "Settings changed somewhere else" is open: nothing saves until it's answered. */
		conflict?: boolean;
		onreload: () => void;
		onlogout: () => void;
	}

	let {
		editor,
		saving,
		saveError = $bindable(''),
		saveWarnings,
		savedAt,
		onsave,
		conflict = false,
		onreload,
		onlogout
	}: Props = $props();
	// A failed save's message is about those edits: it goes once they're saved or reverted.
	$effect(() => {
		if (!editor.dirty) untrack(() => (saveError = ''));
	});

	// Changes apply as they're made, as in System Settings: a moment after the last one, or once
	// a text field is left (never half-typed), and never while a sheet or an alert is open (it
	// saves when that closes). A change that can't be saved waits, with the bar saying why.
	let autosaveTimer: ReturnType<typeof setTimeout> | undefined;
	const modalOpen = () => !!document.querySelector('[data-if-modal], [aria-modal="true"]');
	const typingIn = (): HTMLElement | null => {
		const el = document.activeElement as HTMLElement | null;
		// A field whose value Return just committed (FieldRow marks it) isn't being typed in.
		if (!el?.closest('.if-shell') || el.hasAttribute('data-committed')) return null;
		const text =
			el.matches(
				'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=button])'
			) && el.getAttribute('aria-label') !== 'Search settings';
		return text || el.matches('textarea, [contenteditable="true"]') ? el : null;
	};
	function scheduleSave(ms = 450) {
		clearTimeout(autosaveTimer);
		autosaveTimer = setTimeout(() => autosave(), ms);
	}
	$effect(() => {
		// Every edit (the changed keys are worked out again each time) starts the wait over.
		void editor.changedKeys;
		if (!editor.dirty) return;
		untrack(() => scheduleSave());
	});
	$effect(() => {
		// Answering "Settings changed somewhere else" with Keep Mine saves; Reload drops them.
		if (!conflict && editor.dirty) untrack(() => scheduleSave(150));
	});
	async function autosave(force = false) {
		if (!editor.dirty || conflict) return;
		if (saving || modalOpen()) return scheduleSave(400);
		if (barProblems.length) return;
		const field = force ? null : typingIn();
		if (field) {
			// Saved once the field is left or Return commits it.
			const go = () => {
				field.removeEventListener('change', go);
				field.removeEventListener('focusout', go);
				scheduleSave(120);
			};
			field.addEventListener('change', go);
			field.addEventListener('focusout', go);
			return;
		}
		await saveWithUndo();
	}
	/** Saves now whatever is waiting (⌘S, Lock). */
	async function flush() {
		clearTimeout(autosaveTimer);
		if (editor.dirty && !barProblems.length && !conflict) await saveWithUndo();
	}

	// Each save can be undone: the settings as they were before it, newest last. ⌘Z (outside a
	// text field) and the toast's Undo step back one save at a time.
	const undoStack: { saved: string; what: string }[] = [];
	// A note for the next save's toast instead of the change itself ("Restored the settings…").
	let nextNote: string | null = null;
	async function saveWithUndo(undoing = false) {
		const before = editor.saved;
		const what = nextNote ?? unsavedPhrase ?? plural(Math.max(editor.changeCount, 1), 'change');
		const noted = nextNote !== null;
		nextNote = null;
		// The accounts whose connection this save changed: only their warnings belong in its toast
		// (the status card already says when another account can't connect).
		const reconnected = editor.changedKeys
			.map((k) => /^Accounts\.(\d+)\.(immichServerUrl|apiKey|apiKeyFile)$/.exec(k)?.[1])
			.filter((i): i is string => i !== undefined)
			.map((i) => accountNames[Number(i)]);
		// Settings apply quietly, as in System Settings (⌘Z still steps back); the toast and its
		// Undo are for what's costly to redo: an account added or removed, a secret or password,
		// several settings at once, a restore.
		const weighty =
			noted ||
			editor.changeCount > 1 ||
			editor.changedKeys.some((k) =>
				/^Accounts\.length$|authenticationSecret|adminPassword/.test(k)
			);
		const result = await onsave();
		if (result !== 'saved') {
			if (result === 'failed') showToast({ text: saveError || 'Couldn’t save.', tone: 'error' });
			return;
		}
		if (!undoing) undoStack.push({ saved: before, what });
		// Connection warnings come with every save while an account can't be reached: the status
		// card shows that, so a save only mentions them when it changed the accounts.
		const ownWarnings = saveWarnings.filter((w) =>
			reconnected.some((n) => n && w.startsWith(`${n}:`))
		);
		if (ownWarnings.length)
			showToast({ text: ownWarnings.join(' '), tone: 'warn', undo: !undoing });
		else if (weighty || undoing)
			showToast({ text: undoing ? undidText(what) : what, undo: !undoing });
	}
	// "Progress bar: off" undone reads "Progress bar turned back on"; anything else "Undid …".
	function undidText(what: string) {
		const m = /^(.+): (on|off)$/.exec(what);
		return m ? `${m[1]} turned back ${m[2] === 'on' ? 'off' : 'on'}` : `Undid ${what}`;
	}
	async function undo() {
		const last = undoStack.pop();
		if (!last || saving) return;
		clearTimeout(autosaveTimer);
		const now = editor.saved;
		editor.load(JSON.parse(last.saved));
		editor.saved = now;
		nextNote = last.what;
		await saveWithUndo(true);
	}

	// Alerts: Lock while a change can't be saved yet.
	let alert: { title: string; message?: string; buttons: AlertButton[] } | null = $state(null);
	async function lock() {
		if (editor.dirty && barProblems.length) {
			alert = {
				title: 'Your last change can’t be saved',
				message: `${barProblems[0].text} If you lock now, it will be lost.`,
				buttons: [
					{
						label: 'Lock Anyway',
						role: 'destructive',
						onclick: () => {
							alert = null;
							editor.discard();
							onlogout();
						}
					},
					{ label: 'Cancel', role: 'cancel', preferred: true, onclick: () => (alert = null) }
				]
			};
			return;
		}
		await flush();
		if (!editor.dirty) onlogout();
	}
	// Revert (in the bar while a change can't be saved) puts the settings back as last saved;
	// the bar goes, so focus lands on the page title rather than on nothing.
	function revert() {
		editor.discard();
		[...document.querySelectorAll<HTMLElement>('[data-page-title]')]
			.find((el) => el.getClientRects().length > 0)
			?.focus({ preventScroll: true });
	}

	type PageId = 'photos' | 'look' | 'screens' | 'security' | 'history' | 'advanced';
	const pages: { id: PageId; title: string; glyph: GlyphName; intro: string; tile: string }[] = [
		{
			id: 'photos',
			title: 'Photos',
			glyph: 'images',
			tile: '#0a84ff',
			intro: 'Choose which photos the frame shows.'
		},
		{
			id: 'look',
			title: 'Slideshow & Look',
			glyph: 'play',
			tile: '#bf5af2',
			intro: 'How photos appear on every screen.'
		},
		{
			id: 'screens',
			title: 'Screens',
			glyph: 'tv',
			tile: '#ff9f0a',
			intro: 'The devices showing the frame, and how to add another.'
		},
		{
			id: 'security',
			title: 'Privacy & Security',
			glyph: 'shieldCheck',
			tile: '#636366',
			intro: 'Who can see the photos, and who can change these settings.'
		},
		{
			id: 'history',
			title: 'History & Backup',
			glyph: 'refreshCw',
			tile: '#30d158',
			intro: 'Every saved change, ready to undo, and a copy of the settings to keep.'
		},
		{
			id: 'advanced',
			title: 'Advanced',
			glyph: 'gear',
			tile: '#8e8e93',
			intro: 'Caching, refreshing and home automation.'
		}
	];

	// Where you are lives in the URL hash, one level per segment: "#look/captions",
	// "#photos/account-2". On phones an empty hash is the root list, like iOS Settings. Every
	// move is a history entry, so the browser's Back and the iPhone's swipe go up one level.
	interface Place {
		page: PageId | null;
		account: number | null;
		captions: boolean;
		weather: boolean;
	}
	const readPlace = (): Place => {
		const [raw, sub = ''] =
			typeof window === 'undefined' ? [''] : window.location.hash.slice(1).split('/');
		// Links from before History & Backup, Privacy & Security and Advanced had their own pages.
		const id =
			raw === 'access' ? 'security' : raw === 'security' && sub === 'advanced' ? 'advanced' : raw;
		const page = (pages.find((p) => p.id === id)?.id ?? null) as PageId | null;
		const account =
			page === 'photos' && /^account-\d+$/.test(sub) ? Number(sub.slice(8)) - 1 : null;
		const place = {
			page,
			account,
			captions: page === 'look' && sub === 'captions',
			weather: page === 'look' && sub === 'weather'
		};
		// An address the page can't show as written (#photos/account-1x, #nowhere) is corrected
		// in place to what it shows, not left in the address bar (and the history) as it was.
		if (
			typeof window !== 'undefined' &&
			window.location.hash &&
			window.location.hash !== hashOf(place)
		)
			history.replaceState(
				history.state,
				'',
				hashOf(place) || window.location.pathname + window.location.search
			);
		return place;
	};
	const hashOf = (p: Place) =>
		p.page === null
			? ''
			: `#${p.page}${p.page === 'photos' && p.account !== null ? `/account-${p.account + 1}` : ''}${
					p.page === 'look' && p.captions ? '/captions' : ''
				}${p.page === 'look' && p.weather ? '/weather' : ''}`;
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
			history.replaceState(history.state, '', url);
		} else {
			history.pushState({ immichFrameAdmin: true }, '', url);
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
		const onList = hashPage === null && !matchMedia('(min-width: 48rem)').matches;
		document.title = onList ? 'ImmichFrame Admin' : `${title} – ImmichFrame Admin`;
	});
	let backLabel = $derived(drill?.back ?? 'ImmichFrame');
	function back() {
		// Opened straight at a deep link there's nothing of ours to go back to: go up instead.
		// history.back() lands in applyPlace, which restores the parent's scroll position.
		if (history.state?.immichFrameAdmin) history.back();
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
		// points at), else the chosen option, else the first control on screen (a segmented
		// control keeps a hidden phone-only <select>).
		const group = target.closest('section') ?? target;
		const invalid = [...group.querySelectorAll<HTMLElement>('[aria-invalid="true"]')].find(visible);
		const control =
			invalid ??
			[
				...target.querySelectorAll<HTMLElement>(
					'[role=radio][aria-checked="true"], [role=radio][tabindex="0"]'
				)
			].find(visible) ??
			[
				...target.querySelectorAll<HTMLElement>(
					'button:not([disabled]), input:not([disabled]), select:not([disabled]), [role=switch], a[href]'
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
	// The parent's name while it fits; otherwise "Back", as iOS does (never a cut-off name).
	// Worked out from the text itself (not from the bar's laid-out widths, which settle a frame
	// late): the parent's name stays while it and the centred title both fit, as in iOS.
	let measure: CanvasRenderingContext2D | null = null;
	const textWidth = (text: string, weight: number) => {
		if (typeof document === 'undefined') return 0;
		measure ??= document.createElement('canvas').getContext('2d');
		if (!measure) return 0;
		measure.font = `${weight} 17px ${getComputedStyle(document.body).fontFamily}`;
		return measure.measureText(text).width;
	};
	let backTooLong = $derived.by(() => {
		const label = textWidth(backLabel, 400) + 34; // chevron, gap and padding
		const room = viewportWidth - 16;
		// The parent's name, always (the centred title truncates instead), unless the name itself
		// would take more than about half the bar: then "Back", as iOS does.
		void title;
		return label > room * 0.45;
	});
	let backText = $derived(backTooLong ? 'Back' : backLabel);
	$effect(() => {
		const onScroll = () => (scrolled = window.scrollY > 44);
		onScroll();
		window.addEventListener('scroll', onScroll, { passive: true });
		return () => window.removeEventListener('scroll', onScroll);
	});

	const preview = new AdminPreview();
	let liveScreens: number | null = $state(null);
	let frameVersion = $state('');
	let passwordFromEnvironment = $state(false);

	function countLive(screens: ScreenDto[]) {
		liveScreens = screens.filter(
			(s) => Date.now() - new Date(s.lastSeenUtc!).getTime() < 3 * 60_000
		).length;
	}

	onMount(() => {
		const onHash = () => applyPlace();
		const onBeforeUnload = (e: BeforeUnloadEvent) => {
			if (editor.dirty) e.preventDefault();
		};
		// ⌘S / Ctrl+S saves, as in any editor; ⌘F / Ctrl+F goes to the search field, as in
		// System Settings (on a phone there's no keyboard shortcut to honour).
		const onKey = (e: KeyboardEvent) => {
			if (!(e.metaKey || e.ctrlKey)) return;
			const key = e.key.toLowerCase();
			if (key === 's') {
				e.preventDefault();
				flush();
			} else if (key === 'z' && !e.shiftKey && !typingIn() && !modalOpen() && undoStack.length) {
				// ⌘Z steps back one save, as in any Mac app (a text field keeps its own undo).
				e.preventDefault();
				toast = null;
				undo();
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
		window.addEventListener('popstate', onHash);
		window.addEventListener('beforeunload', onBeforeUnload);
		window.addEventListener('keydown', onKey);
		adminApi
			.getAdminInfo()
			.then((res) => {
				if (res.status !== 200) return;
				frameVersion = res.data.version ?? '';
				passwordFromEnvironment = !!res.data.passwordFromEnvironment;
			})
			.catch(() => {});
		adminApi
			.getScreens()
			.then((res) => res.status === 200 && countLive(res.data))
			.catch(() => {});
		return () => {
			window.removeEventListener('popstate', onHash);
			window.removeEventListener('beforeunload', onBeforeUnload);
			window.removeEventListener('keydown', onKey);
		};
	});

	// After a save, the sample reflects the new choice.
	$effect(() => {
		if (savedAt) preview.load(4);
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
	// Each account's library is loaded here (state made inside a derived isn't tracked by it), then
	// read: a new connection bumps `libraries` so the badge and the card look again.
	let libraries = $state(0);
	$effect(() => {
		for (const account of editor.settings.Accounts ?? []) libraryFor(account);
		untrack(() => libraries++);
	});
	let broken = $derived.by(() => {
		void libraries;
		return brokenAccounts(editor.settings.Accounts ?? []);
	});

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
		if (editor.dirty) nextNote = 'Restored the settings from the file';
		return editor.dirty;
	}

	// The toast: what was just saved, with Undo, for a few seconds (longer for a warning, and not
	// while the pointer or keyboard focus is on it). A failed save stays until it's retried.
	let toast: { text: string; tone?: 'warn' | 'error'; undo?: boolean; id: number } | null =
		$state(null);
	let toastHeld = $state(false);
	let toastId = 0;
	function showToast(t: { text: string; tone?: 'warn' | 'error'; undo?: boolean }) {
		toast = { ...t, id: ++toastId };
	}
	$effect(() => {
		if (!toast || toastHeld || toast.tone === 'error') return;
		const timer = setTimeout(() => (toast = null), toast.tone === 'warn' ? 9_000 : 5_000);
		return () => clearTimeout(timer);
	});
	// A new edit replaces the last confirmation (its Undo would undo the wrong thing mid-edit).
	$effect(() => {
		if (editor.dirty) untrack(() => toast?.tone !== 'error' && (toast = null));
	});

	// The bar only appears while a change can't be saved: it says why and offers Revert.
	let barVisible = $derived.by(() => editor.dirty && barProblems.length > 0);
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
	let accountNames = $derived(
		(editor.settings.Accounts ?? []).map((a, i) => accountLabel(a, i, peekLibrary(a)))
	);
	// One phrase for the unsaved changes when there is one ("Grandpa added"); otherwise the bar
	// counts them, and so does Discard.
	// The live value behind a flat key ("General.showClock", "Accounts.0.showVideos").
	const valueAt = (key: string): unknown => {
		const [scope, a, b] = key.split('.');
		if (scope === 'General') return (editor.settings.General as Record<string, unknown>)?.[a];
		return (editor.settings.Accounts?.[Number(a)] as Record<string, unknown> | undefined)?.[b];
	};
	let unsavedPhrase = $derived(
		editor.dirty
			? describeUnsavedChanges(
					editor.changedKeys,
					(JSON.parse(editor.saved).Accounts ?? []).length,
					(editor.settings.Accounts ?? []).map((a, i) => accountLabel(a, i, peekLibrary(a))),
					valueAt,
					((JSON.parse(editor.saved).Accounts ?? []) as ServerAccountSettings[]).map((a, i) =>
						accountLabel(a, i, peekLibrary(a))
					)
				)
			: null
	);
	// While the bar floats over the bottom of the page, keyboard focus must not land under it
	// (WCAG 2.4.11): scrolling keeps a bar's height clear, and a control tabbed to behind it is
	// scrolled up into view.
	$effect(() => {
		if (!barVisible) return;
		const root = document.documentElement;
		root.style.scrollPaddingBottom = '7rem';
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
		return () => {
			root.style.scrollPaddingBottom = '';
			document.removeEventListener('focusin', onFocus);
		};
	});
	const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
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
	let statusText = $derived(
		liveScreens === null
			? ''
			: liveScreens
				? // "Online", not "showing photos": a screen that's asking may be showing an error.
					`${plural(liveScreens, 'screen')} online`
				: 'No screens online'
	);
</script>

{#snippet badge(n: number)}
	<!-- Red count, as System Settings marks Software Update: read out as part of the row. -->
	<span
		class="mr-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#ff3b30] px-1.5 text-[0.75rem] font-semibold text-white tabular-nums"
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
	<div class="md:hidden {hashPage === null ? '' : 'sticky top-0 z-30'}">
		{#if hashPage === null}
			<div class="px-4 pt-10 pb-28" in:fade={{ duration: 150 }}>
				<!-- iOS collapses the large title while the search field is in use. -->
				{#if !phoneSearchEngaged}
					<h1
						data-page-title
						tabindex="-1"
						class="mb-4 text-[2.125rem] leading-tight font-bold tracking-[-0.02em] outline-none"
						transition:slide={{ duration: 180 }}
					>
						ImmichFrame
					</h1>
				{/if}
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
							{broken}
							accounts={editor.settings.Accounts ?? []}
							{liveScreens}
							{preview}
							onfix={editAccount}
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
									<span class="flex-1 text-[1.0625rem]">{p.title}</span>
									{#if p.id === 'photos' && broken.length}
										{@render badge(broken.length)}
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
							class="flex min-h-11 items-center justify-between py-2 text-[1.0625rem] text-primary"
						>
							Open Frame <Glyph name="externalLink" size={16} />
						</a>
						<button
							type="button"
							class="border-sep flex min-h-11 w-full items-center justify-between border-t py-2 text-left text-[1.0625rem] text-primary"
							onclick={lock}
						>
							Lock <Glyph name="lock" size={16} />
						</button>
					</div>
					<p class="text-label-2 mt-3 px-4 text-[0.8125rem]">
						{statusText}{statusText && frameVersion ? ' · ' : ''}{frameVersion
							? `ImmichFrame ${frameVersion}`
							: ''}
					</p>
				{/if}
			</div>
		{:else}
			<!-- Transparent at the top; the small title, material and hairline fade in once the
			     large title scrolls under the bar, as in iOS. -->
			<!-- The title is centred on the screen, as in iOS, but never wider than the room left
			     after the back button on both sides: a long name truncates instead of overlapping. -->
			<header
				class="sticky top-0 z-30 flex min-h-11 items-center border-b px-2 transition-[background-color,border-color] duration-200 {scrolled
					? 'border-sep bg-[rgb(249_249_249/0.92)] backdrop-blur-[20px] backdrop-saturate-[180%] dark:bg-[rgb(22_22_22/0.92)]'
					: 'border-transparent'}"
			>
				<button
					type="button"
					bind:clientWidth={backWidth}
					class="relative z-10 flex min-h-11 max-w-[45%] min-w-11 items-center gap-0.5 rounded-md px-1 text-[1.0625rem] whitespace-nowrap text-primary"
					aria-label="Back to {backLabel}"
					onclick={back}
				>
					<Glyph name="chevronLeft" size={22} stroke={2.2} />
					<!-- The parent's name, as iOS does; "Back" once the centred title shows and both
					     won't fit. -->
					<span class="truncate">{backText}</span>
				</button>
				<span
					class="pointer-events-none absolute left-1/2 -translate-x-1/2 truncate text-center text-[1.0625rem] font-semibold transition-opacity duration-200 {scrolled
						? 'opacity-100'
						: 'opacity-0'}"
					style="max-width: calc(100% - {2 * backWidth + 24}px)"
					aria-hidden={!scrolled}>{title}</span
				>
			</header>
		{/if}
	</div>

	<div class="flex">
		<!-- Desktop sidebar: its own surface, flush left. Brand, search, sections; status and
		     actions at the bottom. -->
		<div class="bg-sidebar border-sep hidden w-60 shrink-0 border-r backdrop-blur-xl md:block">
			<aside class="sticky top-0 flex h-dvh flex-col justify-between px-2.5 pt-5 pb-4">
				<div>
					<div class="mb-4 flex items-center gap-2.5 px-2">
						<img src="/logo.svg" alt="" class="h-7 w-7" />
						<span class="text-[0.9375rem] font-semibold tracking-tight">ImmichFrame</span>
					</div>
					<SettingsSearch
						onpick={jumpTo}
						general={editor.settings.General ?? {}}
						accounts={accountNames}
						bind:searching={sidebarSearching}
					/>
					{#if !sidebarSearching}
						<nav class="mt-3 flex flex-col gap-0.5" aria-label="Sections">
							{#each pages as p (p.id)}
								{@const selected = page === p.id}
								<a
									href="#{p.id}"
									class="flex items-center gap-2.5 rounded-[6px] px-2 py-[5px] text-[0.875rem] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary {selected
										? 'bg-accent'
										: 'hover:bg-black/5 dark:hover:bg-white/10'}"
									aria-current={selected ? 'page' : undefined}
									onclick={(e) => {
										e.preventDefault();
										go(p.id);
									}}
								>
									{@render tile(p, 24)}
									<span class="flex-1">{p.title}</span>
									{#if p.id === 'photos' && broken.length}
										{@render badge(broken.length)}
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
						class="flex items-center gap-2.5 rounded-[6px] px-2 py-[5px] text-[0.875rem] hover:bg-black/5 dark:hover:bg-white/10"
					>
						<span class="text-label-2 flex w-6 justify-center"
							><Glyph name="externalLink" size={16} /></span
						>
						Open Frame
					</a>
					<button
						type="button"
						class="flex items-center gap-2.5 rounded-[6px] px-2 py-[5px] text-left text-[0.875rem] hover:bg-black/5 dark:hover:bg-white/10"
						onclick={lock}
					>
						<span class="text-label-2 flex w-6 justify-center"><Glyph name="lock" size={16} /></span
						>
						Lock
					</button>
					<!-- Status as small print, like the version: Screens in the list above has the details. -->
					<div class="mt-2 px-2 text-[0.75rem] leading-relaxed text-[#58585d] dark:text-[#a1a1a6]">
						{#if statusText}
							<p class="flex items-center gap-1.5">
								<span
									class="h-1.5 w-1.5 rounded-full {liveScreens ? 'bg-[#30d158]' : 'bg-[#8e8e93]'}"
								></span>
								{statusText}
							</p>
						{/if}
						{#if frameVersion}<p>ImmichFrame {frameVersion}</p>{/if}
					</div>
				</div>
			</aside>
		</div>

		<main
			class="relative min-w-0 flex-1 px-4 pb-36 md:px-10 md:pt-10 {hashPage === null
				? 'hidden md:block'
				: 'pt-4'}"
		>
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
						if (history.state?.immichFrameAdmin) {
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
				<span class="ml-2 truncate text-[0.9375rem] font-semibold" aria-hidden="true">{title}</span>
			</div>
			<div class="mx-auto max-w-[44rem]">
				{#key page}
					<div in:fly={{ y: 6, duration: 220, easing: cubicOut }}>
						{#if drill}
							<!-- Desktop only: the phone's nav bar already carries the back button. -->
							<button
								type="button"
								class="if-not-mac -ml-1 mb-1 hidden items-center gap-0.5 rounded-md text-[0.875rem] text-primary focus-visible:outline-2 focus-visible:outline-primary md:inline-flex"
								onclick={back}
							>
								<Glyph name="chevronLeft" size={18} stroke={2.2} />
								{drill.back}
							</button>
						{/if}
						<h1
							data-page-title
							tabindex="-1"
							class="text-[2.125rem] leading-tight font-bold tracking-[-0.02em] [overflow-wrap:anywhere] outline-none md:text-[2rem] md:tracking-[-0.025em]"
						>
							{title}
						</h1>
						<!-- No subtitle under the title, as in System Settings and iOS Settings. -->
						<div class="mb-7"></div>

						<div class="flex flex-col gap-7">
							{#if page === 'photos'}
								{#if photosAccount === null && (editor.settings.Accounts ?? []).length > 0}
									<FrameStatus
										accountsBelow
										{broken}
										accounts={editor.settings.Accounts ?? []}
										{liveScreens}
										{preview}
										onfix={editAccount}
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
										bind:selected={photosAccount}
										startNew={startNewAccount}
										onstartednew={() => (startNewAccount = false)}
										openIndex={editAccountIndex}
										onopened={() => (editAccountIndex = null)}
									/>
								{/key}
								{#if photosAccount === null && broken.length < (editor.settings.Accounts ?? []).length}<UpNext
										{preview}
									/>{/if}
							{:else if page === 'look'}
								<div class="flex flex-col gap-7">
									<!-- The full preview on Slideshow & Look; smaller on its sub-pages, so their
									     settings start on the first screen; none on Weather while it's off. -->
									{#if !(lookWeather && !editor.settings.General?.weatherApiKey)}
										<div class={lookCaptions || lookWeather ? 'mx-auto w-full max-w-[26rem]' : ''}>
											<LivePreview general={editor.settings.General ?? {}} {preview} />
										</div>
									{/if}
									<div class="flex min-w-0 flex-col gap-7">
										{#key editor.version}
											<PageLook
												general={editor.settings.General ?? (editor.settings.General = {})}
												bind:captions={lookCaptions}
												bind:weather={lookWeather}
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
									refreshKey={savedAt}
									dirty={editor.dirty}
									accounts={editor.settings.Accounts ?? []}
									onrestored={(when) => {
										undoStack.push({ saved: editor.saved, what: 'Restore' });
										onreload();
										showToast({
											text: `Restored the settings from ${when
												.replace(/^(Today|Yesterday), /, (_, d) => `${d.toLowerCase()} at `)
												.replace(/, /, ' at ')}`,
											undo: true
										});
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
		</main>
	</div>
	<!-- The save bar floats over the content column, in translucent material. It sits outside
	     the column so it also shows over the phone's root list, where the column is hidden. -->
	<!-- Only while a change can't be saved: why (a link to the setting), and Revert. -->
	{#if barVisible}
		<div
			class="if-savebar pointer-events-none fixed inset-x-0 bottom-0 z-40"
			transition:fly={{ y: 16, duration: 200 }}
		>
			<div class="if-savebar-fade p-4 md:ml-[15rem]">
				<div
					class="pointer-events-auto mx-auto flex max-w-[44rem] flex-wrap items-center justify-between gap-3 rounded-2xl if-material bg-white/97 px-4 py-3 shadow-[0_8px_24px_rgb(0_0_0/0.12),0_0_0_0.5px_rgb(0_0_0/0.1)] backdrop-blur-[20px] backdrop-saturate-[180%] dark:bg-[rgb(30_30_30/0.97)] dark:shadow-[0_8px_24px_rgb(0_0_0/0.4),0_0_0_0.5px_rgb(255_255_255/0.12)]"
					role="region"
					aria-label="Change not saved"
					aria-live="polite"
				>
					<div class="min-w-0 flex-1">
						<p class="text-[0.8125rem] font-semibold">Not saved</p>
						{#if barProblems[0]?.at}
							<button
								type="button"
								class="text-left text-[0.8125rem] [overflow-wrap:anywhere] text-[#d70015] underline-offset-2 hover:underline dark:text-[#ff6961]"
								onclick={() => {
									const at = barProblems[0].at!;
									jumpTo({ ...at, pageTitle: at.page });
								}}
								>{barProblems.length > 1
									? `${barProblems[0].text.replace(/\.$/, '')} (and ${barProblems.length - 1} more)`
									: barProblems[0].text}</button
							>
						{:else}
							<p
								class="text-[0.8125rem] [overflow-wrap:anywhere] text-[#d70015] dark:text-[#ff6961]"
							>
								{barProblems[0]?.text}
							</p>
						{/if}
					</div>
					<Btn
						variant="outline"
						color="secondary"
						size="small"
						disabled={saving}
						class="if-hit"
						onclick={revert}
					>
						Revert
					</Btn>
				</div>
			</div>
		</div>
	{/if}

	<!-- What was just saved, with Undo: a small pill at the bottom, over the content column. -->
	{#if toast && !barVisible}
		{#key toast.id}
			<div
				class="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:ml-[15rem]"
				transition:fly={{ y: 12, duration: 200 }}
			>
				<div
					class="if-savebar-toast pointer-events-auto flex max-w-[min(36rem,100%)] items-center gap-3 rounded-full if-material bg-white/97 py-2 pr-2 pl-4 shadow-[0_8px_24px_rgb(0_0_0/0.14),0_0_0_0.5px_rgb(0_0_0/0.1)] backdrop-blur-[20px] backdrop-saturate-[180%] dark:bg-[rgb(44_44_46/0.97)] dark:shadow-[0_8px_24px_rgb(0_0_0/0.4),0_0_0_0.5px_rgb(255_255_255/0.12)] {toast.tone ===
					'warn'
						? 'rounded-2xl'
						: ''}"
					role={toast.tone === 'error' ? 'alert' : 'status'}
					aria-live={toast.tone === 'error' ? 'assertive' : 'polite'}
					onpointerenter={() => (toastHeld = true)}
					onpointerleave={() => (toastHeld = false)}
					onfocusin={() => (toastHeld = true)}
					onfocusout={() => (toastHeld = false)}
				>
					<span
						class="shrink-0 {toast.tone === 'error'
							? 'text-[#ff3b30]'
							: toast.tone === 'warn'
								? 'text-[#ff9f0a]'
								: 'text-[#30d158]'}"
					>
						<Glyph name={toast.tone ? 'triangleAlert' : 'circleCheck'} size={17} stroke={2} />
					</span>
					<p class="line-clamp-3 min-w-0 py-1 text-[0.875rem]" title={toast.text}>
						{toast.text}
					</p>
					{#if toast.tone === 'error'}
						<button
							type="button"
							class="if-hit shrink-0 rounded-full px-3 py-1 text-[0.875rem] font-semibold text-primary hover:bg-primary/10"
							onclick={() => {
								toast = null;
								autosave(true);
							}}>Try Again</button
						>
						<button
							type="button"
							class="if-hit shrink-0 rounded-full px-3 py-1 text-[0.875rem] font-medium text-primary hover:bg-primary/10"
							onclick={() => {
								toast = null;
								revert();
							}}>Revert</button
						>
					{:else if toast.undo && undoStack.length}
						<button
							type="button"
							class="if-hit shrink-0 rounded-full px-3 py-1 text-[0.875rem] font-semibold text-primary hover:bg-primary/10"
							title="Undo (⌘Z)"
							onclick={() => {
								toast = null;
								undo();
							}}>Undo</button
						>
					{:else}
						<span class="w-2"></span>
					{/if}
				</div>
			</div>
		{/key}
	{/if}
</div>

{#if alert}
	<AlertDialog title={alert.title} message={alert.message} buttons={alert.buttons} />
{/if}
