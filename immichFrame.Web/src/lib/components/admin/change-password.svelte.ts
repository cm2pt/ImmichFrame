import { changePasswordState } from './sign-in';

/**
 * The Change Password sheet's state: the two fields, and Change, which stays off until the
 * password could sign in (setup's rules and words, see changePasswordState). `save` gets the
 * new password once Change goes through.
 */
export class PasswordChange {
	password = $state('');
	repeat = $state('');
	/** Problems are said once Password is left, Repeat typed in, or Change pressed. */
	checked = $state(false);
	state = $derived(changePasswordState(this.password, this.repeat, this.checked));

	private readonly save: (password: string) => void;

	constructor(save: (password: string) => void) {
		this.save = save;
	}

	/** The sheet's Change button. */
	get confirm() {
		return { label: 'Change', disabled: !this.state.ready, onconfirm: () => this.submit() };
	}

	/** Change (or Return): saves the password if it could sign in; says why not otherwise. */
	submit(): boolean {
		this.checked = true;
		if (!this.state.ready) return false;
		this.save(this.password);
		this.clear();
		return true;
	}

	clear() {
		this.password = this.repeat = '';
		this.checked = false;
	}
}
