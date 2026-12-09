import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import SettingsBackup from './settings-backup.svelte';

describe('the Backup group', () => {
	// REGRESSION: the same action was “Export…” on a Mac and iPad and “Export Settings…” on an
	// iPhone.
	it('calls the export action “Export Settings…” on every device', () => {
		const body = render(SettingsBackup, {
			props: { saved: { General: {}, Accounts: [] }, onrestore: () => true }
		}).body;
		expect(body.match(/>Export Settings…</g)).toHaveLength(2);
		expect(body).not.toContain('>Export…<');
	});
});
