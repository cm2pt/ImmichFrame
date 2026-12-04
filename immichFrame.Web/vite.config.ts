import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// The API the dev server proxies to; set IMMICHFRAME_API to run several checkouts side by side.
const api = process.env.IMMICHFRAME_API ?? 'http://localhost:5217';

export default defineConfig({
	plugins: [sveltekit()],
	server: {
		proxy: {
			'/api': api,
			'/static': api
		}
	}
});