<script lang="ts">
	import { Ring } from '@shilo/bronze-ui/svelte';
	import { t } from 'whisper-i18n/svelte';
	import type { Box } from './geometry.ts';
	/** `area`: the part of the window that no bar, panel or sheet covers; the spinner stands in its middle.
	 *  Without one it centers in its container. */
	/** `recover`: offers Reload after a long wait; a character switch has the rest of the Studio instead. */
	let { area, recover = true }: { area?: Box; recover?: boolean } = $props();
	// A stuck database never reports an error, so a long wait offers a way out.
	const SLOW_MS = 10_000;
	let slow = $state(false);
	$effect(() => {
		if (!recover) return;
		const timer = setTimeout(() => (slow = true), SLOW_MS);
		return () => clearTimeout(timer);
	});
</script>

<!-- A spinner says enough on the stage; the words are for screen readers until the wait gets long. -->
<div
	class={['world-loading', { slow }]}
	style={area &&
		`position:fixed;inset:${area.t}px auto auto ${area.l}px;width:${area.r - area.l}px;height:${area.b - area.t}px`}
>
	<!-- The floor's texture and light vary, so the spinner brings its own surface. -->
	<div class="world-loading-surface bu-floating">
		<Ring size={28} />
		<span class="world-loading-label" role="status"
			>{t(slow ? 'common.stillLoading' : 'common.loading')}</span
		>
		{#if slow}<button class="bu-btn" data-variant="outline" onclick={() => location.reload()}
				>{t('common.reload')}</button
			>{/if}
	</div>
</div>
