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
	import { serverMessage, signInError } from './sign-in';
	import { SaveEngine, type PutResult } from './admin-save.svelte';
	import { failedSaveMessage } from './admin-save-words';
	import { UNREACHABLE } from './admin-library.svelte';
	import AlertDialog from './alert-dialog.svelte';

	const NBSP = '\u00a0';

	type PageState = 'loading' | 'setup' | 'disabled' | 'file' | 'login' | 'editor' | 'error';

	let pageState: PageState = $state('loading');
	const editor = new AdminEditor();
	adminApi.trackEditedAccounts(() => editor.settings.Accounts ?? []);
	const engine = new SaveEngine(editor, { put });
	let loginError = $state('');
	let setupError = $state('');
	let setupFailure = $state('');
	let setupRefused = $state<string | null>(null);
	const SETUP_FAILED = 'Setup failed. Check the server logs and try again.';

	// The tab says where you are; signing in is a screen of its own.
	$effect(() => {
		// One suffix everywhere, the editor's own ("Photos – ImmichFrame Admin").
		if (pageState === 'login') document.title = 'Sign In – ImmichFrame Admin';
		else if (pageState === 'setup') document.title = 'Set Up – ImmichFrame Admin';
		else if (pageState === 'error') document.title = 'Can’t Connect – ImmichFrame Admin';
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
		try {
			const res = await adminApi.setup(password);
			if (res.status == 400) {
				// The server refused the password, and says why ("Use at least 8 characters.").
				setupError = serverMessage(res.data) ?? SETUP_FAILED;
				setupRefused = password;
				return;
			}
			if (res.status != 200) {
				// Not the password's fault: a gateway that couldn't reach the server, or trouble there.
				setupFailure = [502, 503, 504].includes(res.status)
					? `${UNREACHABLE} Try again.`
					: (serverMessage(res.data) ?? SETUP_FAILED);
				return;
			}
			adminPasswordStore.set(password);
			await loadSettings();
		} catch {
			setupFailure = `${UNREACHABLE} Try again.`;
		}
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
			} else if ((res.status as number) === 429) {
				// Signed in too often with a wrong password: not a wrong password itself, and the
				// sign-in screen says when to try again.
				adminPasswordStore.set(null);
				loginError = signInError(429, res.headers.get('Retry-After')) ?? '';
				pageState = 'login';
			} else if (res.status == 401) {
				// Only the server refusing the password means it's wrong.
				adminPasswordStore.set(null);
				loginError = signInError(401) ?? '';
				pageState = 'login';
			} else {
				// Anything else is the server having trouble: the session stays, and Try Again (or
				// the retry every few seconds) picks up where it left off.
				pageState = 'error';
			}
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
	async function put(sent: ServerSettings, overwrite: boolean): Promise<PutResult> {
		const res = await adminApi.updateSettings(sent, overwrite);
		if (res.status == 409) {
			// What the server holds now, so undoing Keep Mine can bring it back.
			const theirs = await adminApi.peekSettings().catch(() => null);
			return { kind: 'conflict', theirs };
		}
		if (res.status == 200) {
			// A new admin password signs this browser in with it.
			if (sent.General?.adminPassword && sent.General.adminPassword !== get(adminPasswordStore)) {
				adminPasswordStore.set(sent.General.adminPassword);
			}
			adminApi.setSavedAccounts(sent.Accounts ?? []);
			return { kind: 'saved', warnings: res.data.warnings ?? [] };
		}
		if (res.status == 401) {
			draftBeforeSignIn = editor.snapshot();
			draftVersion = adminApi.settingsVersionNow();
			adminPasswordStore.set(null);
			loginError = 'Session expired. Sign in again.';
			pageState = 'login';
			return { kind: 'signed-out' };
		}
		// The server's own explanation when it sent one; otherwise what kind of failure it was.
		return {
			kind: 'failed',
			final: res.status == 400,
			message: failedSaveMessage(res.status, res.data)
		};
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
		<AdminEditorShell
			{editor}
			{engine}
			onreload={loadSettings}
			onreloadtheirs={reloadTheirs}
			onlogout={logout}
		/>
	{:else}
		<AppShell class="bg-transparent px-4">
			<div class="p-4 pb-24">
				{#if pageState === 'loading'}
					<div class="flex justify-center pt-32" role="status" aria-label="Loading">
						<LoadingSpinner size="large" />
					</div>
				{:else if pageState === 'error'}
					<!-- Said plainly, with a way to try again; it also tries by itself every few seconds. -->
					<div class="mx-auto flex max-w-sm flex-col items-center pt-24 text-center" role="alert">
						<p class="text-[1.25rem] font-semibold">Can’t Connect to ImmichFrame</p>
						<p class="text-label-2 mt-2 text-[0.9375rem]">
							{UNREACHABLE} This page keeps trying.
						</p>
						<button
							type="button"
							class="mt-5 min-h-11 rounded-full bg-[var(--if-accent-fill)] px-6 text-[1.0625rem] font-semibold text-white"
							onclick={loadStatus}>Try Again</button
						>
					</div>
				{:else if pageState === 'setup'}
					<AdminSetup
						error={setupError}
						refused={setupRefused}
						failure={setupFailure}
						onsetup={setup}
					/>
				{:else if pageState === 'disabled' || pageState === 'file'}
					<!-- Laid out as Can't Connect: a title and what to do, with no card. -->
					<div class="mx-auto flex max-w-sm flex-col items-center pt-24 text-center">
						{#if pageState === 'disabled'}
							<h1 class="text-[1.25rem] font-semibold">Admin Page Is Turned Off</h1>
							<p class="text-label-2 mt-2 text-[0.9375rem]">
								This ImmichFrame has no admin password. Set <code class="font-mono text-[0.875rem]"
									>IMMICHFRAME_ADMIN_PASSWORD</code
								> and restart the container to get in.
							</p>
						{:else}
							<h1 class="text-[1.25rem] font-semibold">Settings Come from a Config File</h1>
							<p class="text-label-2 mt-2 text-[0.9375rem]">
								ImmichFrame reads its settings from <code class="font-mono text-[0.875rem]"
									>Settings.yml</code
								>
								or <code class="font-mono text-[0.875rem]">Settings.json</code>, so this page can’t
								change them. Edit the file and restart ImmichFrame.
							</p>
						{/if}
					</div>
				{:else if pageState === 'login'}
					<AdminLogin error={loginError} onlogin={login} />
				{/if}
			</div>
		</AppShell>
	{/if}
</div>

{#if engine.conflict === 'asking' && pageState === 'editor'}
	<AlertDialog
		title={`Settings changed somewhere${NBSP}else`}
		message="They were changed on another device after this page loaded them."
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
