<script lang="ts">
	import { onMount } from 'svelte';
	import { get } from 'svelte/store';
	import { AppShell, Card, CardBody, Code, Heading, LoadingSpinner, Text } from '@immich/ui';
	import * as adminApi from '$lib/services/admin';
	import { AdminUiState, type ServerSettings } from '$lib/immichFrameApi';
	import { adminPasswordStore } from '$lib/stores/admin.store';
	import { AdminEditor } from './admin-editor.svelte';
	import AdminEditorShell from './admin-editor-shell.svelte';
	import AdminLogin from './admin-login.svelte';
	import AdminSetup from './admin-setup.svelte';
	import { invalidFormats } from './format-presets';
	import { settingLabel } from './admin-history';
	import { savedConnections } from './admin-library.svelte';
	import type { SaveOutcome } from './save-flow.svelte';

	type PageState = 'loading' | 'setup' | 'disabled' | 'file' | 'login' | 'editor' | 'error';

	let pageState: PageState = $state('loading');
	const editor = new AdminEditor();
	adminApi.trackEditedAccounts(() => editor.settings.Accounts ?? []);
	let loginError = $state('');
	let setupError = $state('');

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
		setupError = '';
		try {
			const res = await adminApi.setup(password);
			if (res.status != 200) {
				setupError = 'Setup failed. Check the server logs and try again.';
				return;
			}
			adminPasswordStore.set(password);
			await loadSettings();
		} catch {
			setupError = 'Setup failed. Is the server reachable?';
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
				// Edits made before the session expired come back as unsaved changes.
				if (draftBeforeSignIn) {
					editor.settings = draftBeforeSignIn;
					draftBeforeSignIn = null;
					adminApi.useSettingsVersion(draftVersion);
				}
				savedConnections(res.data.Accounts ?? []);
				pageState = 'editor';
				loginError = '';
			} else {
				adminPasswordStore.set(null);
				loginError = 'Incorrect password.';
				pageState = 'login';
			}
		} catch {
			pageState = 'error';
		}
	}

	function login(password: string) {
		adminPasswordStore.set(password);
		loadSettings();
	}

	function logout() {
		adminPasswordStore.set(null);
		loginError = '';
		pageState = 'login';
	}

	// The session ended: the edits wait for signing in again.
	function signedOut(): SaveOutcome {
		draftBeforeSignIn = editor.dirty ? editor.snapshot() : null;
		draftVersion = adminApi.settingsVersionNow();
		adminPasswordStore.set(null);
		loginError = 'Session expired. Sign in again.';
		pageState = 'login';
		return { result: 'signed-out' };
	}

	const noConnection = 'Couldn’t save. Check the connection to ImmichFrame.';
	async function save(): Promise<SaveOutcome> {
		if (invalidFormats.size > 0 || editor.problems.length > 0) return { result: 'invalid' };
		try {
			const sent = editor.snapshot();
			const res = await adminApi.updateSettings(sent as ServerSettings);
			if (res.status == 409) return { result: 'conflict' };
			if (res.status == 401) return signedOut();
			if (res.status == 200) {
				// A new admin password signs this browser in with it. Only when this save changed it:
				// with IMMICHFRAME_ADMIN_PASSWORD set, the stored one isn't the password in use.
				const passwordBefore = (JSON.parse(editor.saved) as ServerSettings).General?.adminPassword;
				const password = sent.General?.adminPassword;
				if (password && password !== passwordBefore) {
					adminPasswordStore.set(password);
				}
				editor.markSaved(sent);
				savedConnections(sent.Accounts ?? []);
				return { result: 'saved', warnings: res.data.warnings ?? [] };
			}
			const data = res.data as
				| { detail?: string; errors?: Record<string, string[]> }
				| string
				| null;
			// The server couldn't read a value at all (model binding): name the setting.
			const unreadable =
				typeof data === 'object' && data?.errors
					? (Object.keys(data.errors).find((k) => k.startsWith('$')) ?? Object.keys(data.errors)[0])
							?.replace(/^\$\.?/, '')
							.replace(/\[\d+\]/g, '')
							.split('.')
							.at(-1)
					: undefined;
			// The server's own explanation (JSON detail) when it sent one; any other body (a
			// proxy's error page, plain text) shows only as its status.
			const error =
				(typeof data === 'object' && data?.detail) ||
				(unreadable
					? `Couldn’t save: “${settingLabel(unreadable)}” has a value the server can’t read.`
					: '') ||
				noConnection;
			return { result: 'failed', error, refused: res.status == 400 };
		} catch {
			return { result: 'failed', error: noConnection };
		}
	}

	async function restore(version: number): Promise<SaveOutcome> {
		try {
			const res = await adminApi.restoreSettingsVersion(version);
			if (res.status == 409) return { result: 'conflict' };
			if (res.status == 401) return signedOut();
			if (res.status == 200) return { result: 'saved', warnings: res.data.warnings ?? [] };
			// Not in the history any more, or not usable: said as the server puts it.
			if (res.status == 400 || res.status == 404)
				return { result: 'failed', error: res.data.detail ?? undefined, refused: true };
		} catch {
			// said below
		}
		return { result: 'failed' };
	}

	// "Keep Mine": the edits stay, now made on what the other device saved.
	async function rebase(): Promise<boolean> {
		try {
			const res = await adminApi.getSettings();
			if (res.status != 200) return false;
			editor.rebase(res.data);
			adminApi.setSavedAccounts(res.data.Accounts ?? []);
			return true;
		} catch {
			return false;
		}
	}
</script>

<div class="if-admin min-h-dvh">
	{#if pageState === 'editor'}
		<AdminEditorShell
			{editor}
			onsave={save}
			onrestore={restore}
			onrebase={rebase}
			onreload={loadSettings}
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
							The server isn’t answering. It may be restarting; this page keeps trying.
						</p>
						<button
							type="button"
							class="mt-5 min-h-11 rounded-full bg-[var(--if-accent-fill)] px-6 text-[1.0625rem] font-semibold text-white"
							onclick={loadStatus}>Try Again</button
						>
					</div>
				{:else if pageState === 'setup'}
					<AdminSetup error={setupError} onsetup={setup} />
				{:else if pageState === 'disabled'}
					<Card class="mx-auto mt-24 max-w-lg">
						<CardBody class="text-center">
							<Heading size="large" class="mb-4">Admin UI is disabled</Heading>
							<Text class="text-label-2">
								This instance is already configured but has no admin password. Set the
								<Code>IMMICHFRAME_ADMIN_PASSWORD</Code> environment variable and restart the container
								to get in.
							</Text>
						</CardBody>
					</Card>
				{:else if pageState === 'file'}
					<Card class="mx-auto mt-24 max-w-lg">
						<CardBody class="text-center">
							<Heading size="large" class="mb-4">Settings come from a config file</Heading>
							<Text class="text-label-2">
								This instance is configured declaratively. The admin UI is disabled. Edit
								<Code>Settings.yml</Code> or <Code>Settings.json</Code> and restart ImmichFrame to apply
								changes.
							</Text>
						</CardBody>
					</Card>
				{:else if pageState === 'login'}
					<AdminLogin error={loginError} onlogin={login} />
				{/if}
			</div>
		</AppShell>
	{/if}
</div>
