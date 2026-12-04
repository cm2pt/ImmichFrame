import { describe, expect, it } from 'vitest';
import html from '../../../app.html?raw';

// The inline script in app.html that paints the admin page's canvas before any module loads.
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
	.map((m) => m[1])
	.find((s) => s.includes('if-admin-root'));

function run(path: string, saved: string | null, systemDark: boolean) {
	const classes = new Set<string>();
	const meta = { content: '#000000' };
	const env = {
		location: { pathname: path },
		document: {
			documentElement: { classList: { add: (...c: string[]) => c.forEach((x) => classes.add(x)) } },
			querySelector: () => meta
		},
		localStorage: { getItem: () => saved },
		matchMedia: () => ({ matches: systemDark })
	};
	new Function('location', 'document', 'localStorage', 'matchMedia', script!)(
		env.location,
		env.document,
		env.localStorage,
		env.matchMedia
	);
	return { classes: [...classes].sort(), theme: meta.content };
}

describe('admin canvas before hydration', () => {
	it('REGRESSION: /admin gets its light canvas before scripts load, not the frame black (G-F20)', () => {
		// The page flashed black on every load in light mode until the app had started.
		expect(script).toBeDefined();
		expect(html).toMatch(/html\.if-admin-root\s*\{[^}]*background-color:\s*#f5f5f7/);
		expect(run('/admin', null, false)).toEqual({
			classes: ['if-admin-root', 'light'],
			theme: '#f5f5f7'
		});
	});

	it('follows the saved appearance, then the system one', () => {
		expect(run('/admin/', JSON.stringify('dark'), false).classes).toContain('dark');
		expect(run('/admin', JSON.stringify('light'), true).classes).toContain('light');
		expect(run('/admin', JSON.stringify('system'), true).classes).toContain('dark');
		expect(run('/admin', 'not json', true).classes).toContain('dark');
	});

	it('leaves the frame alone', () => {
		expect(run('/', null, false)).toEqual({ classes: [], theme: '#000000' });
	});
});
