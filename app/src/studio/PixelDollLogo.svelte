<script lang="ts">
	import { appName } from '../lib/app-build.ts';
	import { assetUrl } from '../lib/assets.ts';
	import { ui } from './state.svelte.ts';
</script>

<img
	src={assetUrl(ui.theme === 'light' ? 'brand/inline-light.svg' : 'brand/inline.svg')}
	alt={appName}
	width="155"
	height="44"
/>

<style>
	img {
		display: block;
		max-width: 100%;
		height: auto;
	}
</style>
