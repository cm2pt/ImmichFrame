/** The devices Add a Screen sets up. */
export type Device = 'appletv' | 'ios' | 'android' | 'browser';

/**
 * What's chosen and typed in Add a Screen: the device, the name that goes into the link, and the
 * name the server was last told (see screenNameSender).
 */
export class AddScreenEntry {
	device = $state<Device>('appletv');
	name = $state('');
	sent = $state('');
}
