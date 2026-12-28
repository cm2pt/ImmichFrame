<script lang="ts">
	interface Props {
		/** Width and height in px; iOS's medium indicator next to body text is about 16. */
		size?: number;
		class?: string;
	}

	let { size = 16, class: cls = '' }: Props = $props();
	const spokes = [0, 1, 2, 3, 4, 5, 6, 7];
</script>

<!-- iOS's activity indicator: eight rounded spokes fading round, stepping from one to the next
     rather than spinning smoothly (a turning arc next to a word reads as a letter "C"). It takes
     the text colour; the words beside it say what is happening. -->
<svg
	class="if-spokes shrink-0 {cls}"
	width={size}
	height={size}
	viewBox="0 0 24 24"
	aria-hidden="true"
>
	{#each spokes as i (i)}
		<rect
			x="10.75"
			y="1.5"
			width="2.5"
			height="6.5"
			rx="1.25"
			fill="currentColor"
			opacity={1 - i * 0.11}
			transform="rotate({-i * 45} 12 12)"
		/>
	{/each}
</svg>

<style>
	.if-spokes {
		animation: if-spokes 0.8s steps(8) infinite;
	}
	@keyframes if-spokes {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.if-spokes {
			animation-duration: 2.4s;
		}
	}
</style>
