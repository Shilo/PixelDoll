<script lang="ts">
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import ConnectAiApps from './ConnectAiApps.svelte';
	import SpendingSettings from './SpendingSettings.svelte';

	let { disabled = false, brokerAvailable }: { disabled?: boolean; brokerAvailable: boolean } =
		$props();
</script>

<div class="hosted-ai-settings">
	{#if !brokerAvailable}
		<!-- Setup and spending still work; only live connections need the broker. -->
		<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
			{text('aiAppsUnavailable')}
		</p>
	{/if}
	<ConnectAiApps {disabled} />
	<SpendingSettings {disabled} />
</div>

<style>
	.hosted-ai-settings {
		display: grid;
		gap: var(--bu-space-4);
	}
	.hosted-ai-settings > p {
		margin: 0;
	}
</style>
