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
	import { serverMessage, signInError } from './sign-in';
	import { invalidFormats } from './format-presets';
	import { settingLabel } from './admin-history';
	import AlertDialog from './alert-dialog.svelte';

	type PageState = 'loading' | 'setup' | 'disabled' | 'file' | 'login' | 'editor' | 'error';

	let pageState: PageState = $state('loading');
	const editor = new AdminEditor();
	adminApi.trackEditedAccounts(() => editor.settings.Accounts ?? []);
	let loginError = $state('');
	let setupError = $state('');
	let saving = $state(false);
	let saveError = $state('');
	let saveWarnings: string[] = $state([]);
	let savedAt = $state(0);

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
				// The server's reason when it gives one ("Use at least 8 characters.").
				setupError =
					serverMessage(res.data) ?? 'Setup failed. Check the server logs and try again.';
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
				adminApi.setSavedAccounts(res.data.Accounts ?? []);
				pageState = 'editor';
				loginError = '';
			} else if ((res.status as number) === 429) {
				// Too many wrong passwords: the server holds off for a while.
				adminPasswordStore.set(null);
				loginError = signInError(429) ?? '';
				pageState = 'login';
			} else {
				adminPasswordStore.set(null);
				loginError = 'Incorrect password.';
				pageState = 'login';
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
		adminPasswordStore.set(null);
		loginError = '';
		pageState = 'login';
	}

	// Saved somewhere else since this page loaded the settings: ask before replacing that.
	let conflict = $state(false);
	/** How a save went, so the shell can confirm it, offer Undo, or stop saving on its own. */
	type SaveResult = 'saved' | 'invalid' | 'conflict' | 'signed-out' | 'failed';
	async function save(overwrite = false): Promise<SaveResult> {
		if (invalidFormats.size > 0 || editor.problems.length > 0) return 'invalid';
		let result: SaveResult = 'failed';
		saving = true;
		saveError = '';
		saveWarnings = [];
		try {
			const sent = editor.snapshot();
			const res = await adminApi.updateSettings(sent as ServerSettings, overwrite);
			if (res.status == 409) {
				conflict = true;
				result = 'conflict';
			} else if (res.status == 200) {
				result = 'saved';
				saveWarnings = res.data.warnings ?? [];
				// A new admin password signs this browser in with it.
				if (sent.General?.adminPassword && sent.General.adminPassword !== get(adminPasswordStore)) {
					adminPasswordStore.set(sent.General.adminPassword);
				}
				editor.markSaved(sent);
				adminApi.setSavedAccounts(sent.Accounts ?? []);
				savedAt = Date.now();
			} else if (res.status == 401) {
				draftBeforeSignIn = editor.snapshot();
				draftVersion = adminApi.settingsVersionNow();
				adminPasswordStore.set(null);
				loginError = 'Session expired. Sign in again.';
				pageState = 'login';
				result = 'signed-out';
			} else {
				const data = res.data as
					| { detail?: string; errors?: Record<string, string[]> }
					| string
					| null;
				// The server couldn't read a value at all (model binding): name the setting.
				const unreadable =
					typeof data === 'object' && data?.errors
						? (
								Object.keys(data.errors).find((k) => k.startsWith('$')) ??
								Object.keys(data.errors)[0]
							)
								?.replace(/^\$\.?/, '')
								.replace(/\[\d+\]/g, '')
								.split('.')
								.at(-1)
						: undefined;
				// The server's own explanation (JSON detail) when it sent one; any other body (a
				// proxy's error page, plain text) shows only as its status.
				saveError =
					(typeof data === 'object' && data?.detail) ||
					(unreadable
						? `Couldn’t save: “${settingLabel(unreadable)}” has a value the server can’t read.`
						: '') ||
					'Couldn’t save. Check the connection to ImmichFrame.';
			}
		} catch {
			saveError = 'Couldn’t save. Check the connection to ImmichFrame.';
		} finally {
			saving = false;
		}
		return result;
	}
</script>

<div class="if-admin min-h-dvh">
	{#if pageState === 'editor'}
		<AdminEditorShell
			{editor}
			{saving}
			bind:saveError
			{saveWarnings}
			{savedAt}
			onsave={() => save()}
			{conflict}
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

{#if conflict}
	<AlertDialog
		title="Settings changed somewhere else"
		message="They were changed on another device or tab after this page loaded them. Keeping yours replaces those changes; reloading shows them and drops yours."
		buttons={[
			{
				label: 'Reload',
				role: 'destructive',
				onclick: () => {
					conflict = false;
					editor.discard();
					loadSettings();
				}
			},
			{
				label: 'Keep Mine',
				onclick: () => {
					conflict = false;
					save(true);
				}
			},
			{ label: 'Cancel', role: 'cancel', preferred: true, onclick: () => (conflict = false) }
		]}
	/>
{/if}
