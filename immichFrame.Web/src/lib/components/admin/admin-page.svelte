<script lang="ts">
	import { onMount } from 'svelte';
	import { get } from 'svelte/store';
	import { AppShell, LoadingSpinner } from '@immich/ui';
	import * as adminApi from '$lib/services/admin';
	import { AdminUiState, type ServerSettings } from '$lib/immichFrameApi';
	import { adminPasswordStore } from '$lib/stores/admin.store';
	import { AdminEditor } from './admin-editor.svelte';
	import AdminEditorShell from './admin-editor-shell.svelte';
	import AdminLogin from './admin-login.svelte';
	import AdminSetup from './admin-setup.svelte';
	import { countDownLockout, passwordSet, setupAnswer, signInAnswer } from './sign-in';
	import { SaveEngine, type PutResult } from './admin-save.svelte';
	import { failedPut } from './admin-save-words';
	import { UNREACHABLE } from './admin-library.svelte';
	import AlertDialog from './alert-dialog.svelte';

	const NBSP = '\u00a0';

	type PageState = 'loading' | 'setup' | 'disabled' | 'file' | 'login' | 'editor' | 'error';

	let pageState: PageState = $state('loading');
	const editor = new AdminEditor();
	adminApi.trackEditedAccounts(() => editor.settings.Accounts ?? []);
	const engine = new SaveEngine(editor, { put, restore, version: adminApi.settingsVersionNow });
	let loginError = $state('');
	let loginLocked = $state(false);
	let setupError = $state('');
	let setupFailure = $state('');
	let setupRefused = $state<string | null>(null);
	// A lockout's countdown, while one runs (a new answer stops it).
	let stopLockout = () => {};
	$effect(() => () => stopLockout());

	// The tab says where you are; signing in is a screen of its own.
	$effect(() => {
		// One suffix everywhere, the editor's own ("Photos – ImmichFrame Admin").
		if (pageState === 'login') document.title = 'Sign In – ImmichFrame Admin';
		else if (pageState === 'setup') document.title = 'Set Up – ImmichFrame Admin';
		else if (pageState === 'error')
			document.title = 'Can’t Connect to ImmichFrame – ImmichFrame Admin';
		else if (pageState === 'disabled')
			document.title = 'Admin Page Is Turned Off – ImmichFrame Admin';
		else if (pageState === 'file')
			document.title = 'Settings Come from a Config File – ImmichFrame Admin';
	});

	onMount(loadStatus);
	// While the server can't be reached, try again every 10 seconds.
	$effect(() => {
		if (pageState !== 'error') return;
		const timer = setInterval(loadStatus, 10_000);
		return () => clearInterval(timer);
	});

	async function loadStatus() {
		try {
			const res = await adminApi.getStatus();
			if (res.status != 200) {
				pageState = 'error';
				return;
			}
			if (res.data.state === AdminUiState.Setup) {
				pageState = 'setup';
				return;
			}
			if (res.data.state === AdminUiState.Disabled) {
				pageState = 'disabled';
				return;
			}
			if (res.data.state === AdminUiState.File) {
				pageState = 'file';
				return;
			}
			if (get(adminPasswordStore)) {
				await loadSettings();
			} else {
				pageState = 'login';
			}
		} catch {
			pageState = 'error';
		}
	}

	// Claims the instance, then signs in with the password just chosen so the user
	// lands straight in the editor to add their first account.
	async function setup(password: string) {
		setupError = setupFailure = '';
		const res = await adminApi.setup(password).catch(() => null);
		const answer = setupAnswer(res);
		if (answer) {
			({ error: setupError, failure: setupFailure } = answer);
			if (setupError) setupRefused = password;
			return;
		}
		adminPasswordStore.set(password);
		await loadSettings();
	}

	// While the admin is open, the page canvas and the browser chrome (theme-color) follow its
	// light or dark background instead of the frame's black.
	$effect(() => {
		const root = document.documentElement;
		root.classList.add('if-admin-root');
		const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
		const before = meta?.content;
		const apply = () => {
			if (meta) meta.content = root.classList.contains('dark') ? '#000000' : '#f5f5f7';
		};
		apply();
		const observer = new MutationObserver(apply);
		observer.observe(root, { attributes: true, attributeFilter: ['class'] });
		return () => {
			observer.disconnect();
			root.classList.remove('if-admin-root');
			if (meta && before) meta.content = before;
		};
	});

	// Unsaved edits kept while signing in again after the session expired.
	let draftBeforeSignIn: ServerSettings | null = null;
	// …and the version they were made from: saving them after signing in again then checks it, so
	// changes saved elsewhere meanwhile bring up "Settings changed somewhere else", not a silent revert.
	let draftVersion: string | null = null;
	async function loadSettings() {
		// A new try: a running lockout countdown stops, whatever the answer (or none).
		stopLockout();
		loginLocked = false;
		try {
			const res = await adminApi.getSettings();
			if (res.status == 200) {
				editor.load(res.data);
				// A new document from the server: what could be undone was made on the old one.
				engine.reset();
				// Edits made before the session expired come back as unsaved changes.
				if (draftBeforeSignIn) {
					editor.settings = draftBeforeSignIn;
					draftBeforeSignIn = null;
					adminApi.useSettingsVersion(draftVersion);
				}
				adminApi.setSavedAccounts(res.data.Accounts ?? []);
				pageState = 'editor';
				loginError = '';
				return;
			}
			// Turned down (a wrong password, or too many), or the server in trouble.
			const answer = signInAnswer(res);
			if (answer.page === 'login') {
				adminPasswordStore.set(null);
				loginError = answer.error;
				if (answer.lockout)
					stopLockout = countDownLockout(
						answer.lockout,
						(words) => (loginError = words),
						(on) => (loginLocked = on)
					);
			}
			pageState = answer.page;
		} catch {
			pageState = 'error';
		}
	}

	/** Settles once the password has been checked, so the sign-in button can show progress. */
	function login(password: string) {
		adminPasswordStore.set(password);
		return loadSettings();
	}

	function logout() {
		// Nothing of this session is saved or undone after it ends.
		engine.reset();
		adminPasswordStore.set(null);
		loginError = '';
		pageState = 'login';
	}

	/** Sends the settings; the save engine decides when, and what the answer means for the page. */
	async function put(sent: ServerSettings, basedOn: boolean | string): Promise<PutResult> {
		const res = await adminApi.updateSettings(sent, basedOn);
		if (res.status != 200) return notTaken(res);
		// A new admin password signs this browser in with it.
		const password = passwordSet(JSON.parse(editor.saved), sent);
		if (password) adminPasswordStore.set(password);
		adminApi.setSavedAccounts(sent.Accounts ?? []);
		return { kind: 'saved', warnings: res.data.warnings ?? [], forAdmin: res.data.settings };
	}

	/** Makes an earlier version current again, and shows it. */
	async function restore(version: number, basedOn: boolean | string): Promise<PutResult> {
		const res = await adminApi.restoreSettingsVersion(version, basedOn);
		if (res.status != 200) return notTaken(res);
		editor.load(res.data.settings ?? {});
		adminApi.setSavedAccounts(res.data.settings?.Accounts ?? []);
		return { kind: 'saved', warnings: res.data.warnings ?? [] };
	}

	/** Why a save or a restore didn't go through. */
	async function notTaken(res: { status: number; data: unknown }): Promise<PutResult> {
		if (res.status == 409) {
			// What the server holds now and its version: the edits are merged into it (and undoing
			// that brings it back).
			const peek = await adminApi.peekSettings().catch(() => null);
			return { kind: 'conflict', theirs: peek?.settings ?? null, version: peek?.version };
		}
		if (res.status == 401) {
			// (A restore from History has none: the page shows what's saved.)
			draftBeforeSignIn = editor.dirty ? editor.snapshot() : null;
			draftVersion = adminApi.settingsVersionNow();
			adminPasswordStore.set(null);
			loginError = 'Session expired. Sign in again.';
			pageState = 'login';
			return { kind: 'signed-out' };
		}
		// The server's own explanation when it sent one; otherwise what kind of failure it was.
		return failedPut(res.status, res.data);
	}

	/** Reload in "Settings changed somewhere else": theirs replaces the edits. */
	function reloadTheirs() {
		engine.reset();
		editor.discard();
		return loadSettings();
	}
</script>

<div class="if-admin min-h-dvh">
	{#if pageState === 'editor'}
		<AdminEditorShell {editor} {engine} onreloadtheirs={reloadTheirs} onlogout={logout} />
	{:else}
		<AppShell class="bg-transparent">
			<div class="p-4 pb-24">
				{#if pageState === 'loading'}
					<main class="flex justify-center pt-32">
						<div role="status" aria-label="Loading"><LoadingSpinner size="large" /></div>
					</main>
				{:else if pageState === 'error'}
					<!-- Said plainly, with a way to try again; it also tries by itself every few seconds.
					     The page's main landmark and heading, as the other states have (sign-in and
					     first run have their own). -->
					<main class="mx-auto max-w-sm pt-24">
						<div class="flex flex-col items-center text-center" role="alert">
							<h1 class="text-[1.25rem] split:text-[20px] font-semibold">
								Can’t Connect to ImmichFrame
							</h1>
							<p class="text-label-2 mt-2 text-[0.9375rem] split:text-[15px]">
								{UNREACHABLE} This page keeps trying.
							</p>
							<button
								type="button"
								class="bg-accent mt-5 min-h-11 rounded-full px-6 text-[1.0625rem] split:text-[17px] font-semibold"
								onclick={loadStatus}>Try Again</button
							>
						</div>
					</main>
				{:else if pageState === 'setup'}
					<AdminSetup
						error={setupError}
						refused={setupRefused}
						failure={setupFailure}
						onsetup={setup}
					/>
				{:else if pageState === 'disabled' || pageState === 'file'}
					<!-- Laid out as Can't Connect: a title and what to do, with no card. -->
					<main class="mx-auto flex max-w-sm flex-col items-center pt-24 text-center">
						{#if pageState === 'disabled'}
							<h1 class="text-[1.25rem] split:text-[20px] font-semibold">
								Admin Page Is Turned Off
							</h1>
							<p class="text-label-2 mt-2 text-[0.9375rem] split:text-[15px]">
								This ImmichFrame has no admin password. Set <code
									class="font-mono text-[0.875rem] split:text-[15px]"
									>IMMICHFRAME_ADMIN_PASSWORD</code
								>
								and run
								<code class="font-mono text-[0.875rem] split:text-[15px]">docker compose up -d</code
								>.
							</p>
						{:else}
							<h1 class="text-[1.25rem] split:text-[20px] font-semibold">
								Settings Come from a Config File
							</h1>
							<p class="text-label-2 mt-2 text-[0.9375rem] split:text-[15px]">
								ImmichFrame reads its settings from <code
									class="font-mono text-[0.875rem] split:text-[15px]">Settings.yml</code
								>
								or <code class="font-mono text-[0.875rem] split:text-[15px]">Settings.json</code>,
								so this page can’t change them. Edit the file and restart ImmichFrame.
							</p>
						{/if}
					</main>
				{:else if pageState === 'login'}
					<AdminLogin error={loginError} locked={loginLocked} onlogin={login} />
				{/if}
			</div>
		</AppShell>
	{/if}
</div>

{#if engine.conflict === 'asking' && pageState === 'editor'}
	<AlertDialog
		title={`Settings changed somewhere${NBSP}else`}
		message={engine.keepMineText}
		buttons={[
			{ label: 'Reload', role: 'destructive', onclick: reloadTheirs },
			{ label: 'Keep Mine', onclick: () => engine.keepMine() },
			{
				label: 'Cancel',
				role: 'cancel',
				preferred: true,
				onclick: () => engine.cancelConflict()
			}
		]}
	/>
{/if}
