// The Mac sidebar's rows (sections, Open Frame, Lock, search results). Selectors start at
// `.if-admin` so they outrank the admin's own `.if-admin :focus-visible` ring.

/** Rows sit 2 px apart: the keyboard ring goes inside them. */
export const sidebarRing =
	'[.if-admin_&:focus-visible]:outline-2 [.if-admin_&:focus-visible]:-outline-offset-2 [.if-admin_&:focus-visible]:outline-[var(--if-accent-fill)]';

/**
 * The selected row: macOS's own selected-row blue (selectedContentBackgroundColor), 5.4:1 with
 * white in light, 6.4:1 in dark; its keyboard ring is white inside the blue, blue still round it.
 */
export const sidebarSelected =
	'bg-[#0063e1] text-white dark:bg-[#0058d0] [.if-admin_&:focus-visible]:outline-none [.if-admin_&:focus-visible]:shadow-[inset_0_0_0_2px_#0063e1,inset_0_0_0_4px_#fff] dark:[.if-admin_&:focus-visible]:shadow-[inset_0_0_0_2px_#0058d0,inset_0_0_0_4px_#fff]';

/**
 * Secondary text on the sidebar (search result groups and reasons, status and version): a step
 * darker than the page's secondary grey, which gives only 4.3:1 on the sidebar's light surface.
 */
export const sidebarLabel = 'text-[#58585d] dark:text-[#a1a1a6]';
