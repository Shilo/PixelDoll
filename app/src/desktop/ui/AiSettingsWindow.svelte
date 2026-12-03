<script lang="ts">
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import ConnectAiApps from './ConnectAiApps.svelte';
</script>

<main>
	<h1>{text('aiApps')}</h1>
	<ConnectAiApps standalone />
</main>

<style>
	main {
		display: grid;
		gap: 1.25rem;
		max-inline-size: 38rem;
		margin-inline: auto;
		padding: clamp(1rem, 4vw, 1.5rem);
		overflow-wrap: anywhere;
	}
</style>
