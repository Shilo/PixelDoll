<script lang="ts">
	import { onMount } from 'svelte';
	import { formatNumber } from 'svelte-whisper';
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import { spendingChanged, spendingStatus, type SpendingAudit } from '../spending.ts';

	let entries = $state<SpendingAudit[]>([]);
	let revision = 0;
	const uid = $props.id();

	async function refresh() {
		const requested = ++revision;
		try {
			const status = await spendingStatus();
			if (requested === revision && status) entries = [...status.audit].reverse();
		} catch (error) {
			console.warn('PixelDoll could not read AI spending activity.', error);
		}
	}

	function describe(entry: SpendingAudit) {
		if (entry.kind !== 'settings')
			return text(entry.kind === 'manual' ? 'spendingActivityManual' : 'spendingActivityAuto', {
				app: entry.client,
				maximum: formatNumber(entry.maximum)
			});
		if (!entry.enabled) return text('spendingActivityDisabled');
		const limit = entry.limit
			? text('spendingActivityLimit', { limit: formatNumber(entry.limit) })
			: text('spendingActivityUnlimited');
		return text('spendingActivityEnabled', { limit });
	}

	onMount(() => {
		const stop = spendingChanged.subscribe(() => void refresh());
		return () => {
			stop();
			revision++;
		};
	});
</script>

<svelte:window onfocus={refresh} />

{#if entries.length}
	<section aria-labelledby="{uid}-heading">
		<h3 id="{uid}-heading">{text('spendingActivity')}</h3>
		<ul>
			{#each entries as entry, index (`${entry.at}:${index}`)}
				<li>{describe(entry)}</li>
			{/each}
		</ul>
	</section>
{/if}
