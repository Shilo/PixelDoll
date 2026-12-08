<script lang="ts">
	// Dropbox glyph, path from Simple Icons (CC0).
	import BrandMark from './BrandMark.svelte';
	let { size = 18 }: { size?: number } = $props();
</script>

<BrandMark
	{size}
	d="M6 1.807 0 5.629l6 3.822 6-3.822zm12 0-6 3.822 6 3.822 6-3.822zM0 13.274l6 3.822 6-3.822-6-3.822zm18-3.822-6 3.822 6 3.822 6-3.822zM6 18.371l6 3.822 6-3.822-6-3.822z"
/>
