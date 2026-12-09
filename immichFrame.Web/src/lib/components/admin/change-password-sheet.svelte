<script lang="ts">
	import Sheet from './sheet.svelte';
	import FieldRow from './field-row.svelte';
	import PageCard from './page-card.svelte';
	import type { PasswordChange } from './change-password.svelte';
	import { setupReturn } from './sign-in';

	interface Props {
		/** The two fields and Change (see PasswordChange). */
		change: PasswordChange;
		onclose: () => void;
	}

	let { change, onclose }: Props = $props();

	// Return in Password with Repeat still empty goes on to Repeat, as on the setup screen.
	function passwordKey(e: KeyboardEvent) {
		if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
		e.preventDefault();
		if (setupReturn(change.password, change.repeat) === 'repeat') {
			change.checked = true;
			document.querySelector<HTMLInputElement>('#password-repeat input')?.focus();
		} else change.submit();
	}
</script>

<!-- A sheet that makes a change: Cancel and Change, in the iPhone's nav bar and at the
     bottom right on a Mac, as the Add Immich Account sheet has them. -->
<Sheet title="Change Password" returnFocusTo="change-password" {onclose} confirm={change.confirm}>
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div onkeydown={passwordKey}>
		<PageCard
			footer={change.state.note}
			footerId="password-note"
			footerError={!!change.state.wrong}
		>
			<FieldRow
				title="Password"
				id="password-new"
				type="password"
				autocomplete="new-password"
				placeholder="At least 8 characters"
				value={change.password}
				oninput={(v) => (change.password = v)}
				onchange={() => (change.checked = true)}
				invalid={change.state.wrong === 'password'}
				describedby="password-note"
			/>
			<FieldRow
				title="Repeat"
				id="password-repeat"
				type="password"
				autocomplete="new-password"
				placeholder="Same password"
				value={change.repeat}
				oninput={(v) => {
					change.repeat = v;
					change.checked = true;
				}}
				invalid={change.state.wrong === 'repeat'}
				describedby="password-note"
			/>
		</PageCard>
	</div>
</Sheet>
