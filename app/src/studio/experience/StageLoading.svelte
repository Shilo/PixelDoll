<script lang="ts">
	import { Ring } from '@shilo/bronze-ui/svelte';
	import { t } from 'whisper-i18n/svelte';
	/** `onStage`: centers where the character will stand instead of in the whole container. */
	/** `recover`: offers Reload after a long wait; a character switch has the rest of the Studio instead. */
	let { onStage = false, recover = true }: { onStage?: boolean; recover?: boolean } = $props();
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
<div class={['world-loading', { 'on-stage': onStage, slow }]}>
	<Ring size={28} />
	<span class="world-loading-label" role="status"
		>{t(slow ? 'common.stillLoading' : 'common.loading')}</span
	>
	{#if slow}<button class="bu-btn" data-variant="outline" onclick={() => location.reload()}
			>{t('common.reload')}</button
		>{/if}
</div>
