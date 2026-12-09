/** Where an alert's buttons go, on each platform, given in reading order. */
export interface OrderedButton {
	role?: 'default' | 'cancel' | 'destructive';
	preferred?: boolean;
}

export type AlertLayout = 'phone-row' | 'phone-stacked' | 'mac-row' | 'mac-stacked';

/**
 * iOS: side by side, Cancel is on the left; stacked, Cancel is at the bottom.
 * macOS: side by side, the preferred (default) button is on the right; stacked, it is on top
 * and Cancel at the bottom. Everything else keeps the order it was given in.
 */
export function alertOrder<T extends OrderedButton>(buttons: T[], layout: AlertLayout): T[] {
	const isCancel = (b: T) => b.role === 'cancel';
	const cancel = buttons.filter(isCancel);
	const rest = buttons.filter((b) => !isCancel(b));
	switch (layout) {
		case 'phone-row':
			return [...cancel, ...rest];
		case 'phone-stacked':
			return [...rest, ...cancel];
		case 'mac-row':
			return [...buttons.filter((b) => !b.preferred), ...buttons.filter((b) => b.preferred)];
		case 'mac-stacked': {
			const preferred = buttons.filter((b) => b.preferred);
			const others = buttons.filter((b) => !b.preferred);
			return [...preferred, ...others.filter((b) => !isCancel(b)), ...others.filter(isCancel)];
		}
	}
}
