import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
	// The API the dev server proxies to; set IMMICHFRAME_API to run several checkouts side by side.
	const api = loadEnv(mode, '.', 'IMMICHFRAME_').IMMICHFRAME_API || 'http://localhost:5217';
	return {
		plugins: [sveltekit()],
		server: {
			proxy: {
				'/api': api,
				'/static': api
			}
		}
	};
});
