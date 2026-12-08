<script lang="ts">
	import { onMount } from 'svelte';
	import { formatNumber, t } from 'svelte-whisper/svelte';
	import { spendingChanged, spendingStatus, type SpendingAudit } from '../spending.ts';

	let entries = $state<SpendingAudit[]>([]);
	let unavailable = $state(false);
	let revision = 0;
	const uid = $props.id();

	async function refresh() {
		const requested = ++revision;
		try {
			const status = await spendingStatus();
			if (requested !== revision) return;
			entries = status ? [...status.audit].reverse() : [];
			unavailable = false;
		} catch (error) {
			console.warn('PixelDoll could not read AI spending activity.', error);
			if (requested === revision) unavailable = true;
		}
	}

	function describe(entry: SpendingAudit) {
		if (entry.kind === 'chat')
			return t('desktop.spendingActivityChat', {
				app: entry.client,
				maximum: formatNumber(entry.maximum),
				reply: entry.reply ?? ''
			});
		if (entry.kind !== 'settings')
			return t(
				entry.kind === 'manual'
					? 'desktop.spendingActivityManual'
					: entry.kind === 'host'
						? 'desktop.spendingActivityHost'
						: 'desktop.spendingActivityAuto',
				{
					app: entry.client,
					maximum: formatNumber(entry.maximum)
				}
			);
		if (!entry.enabled) return t('desktop.spendingActivityDisabled');
		const limit = entry.limit
			? t('desktop.spendingActivityLimit', { limit: formatNumber(entry.limit) })
			: t('desktop.spendingActivityUnlimited');
		return t('desktop.spendingActivityEnabled', { limit });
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

{#if entries.length || unavailable}
	<section aria-labelledby="{uid}-heading">
		<h3 id="{uid}-heading">{t('desktop.spendingActivity')}</h3>
		{#if unavailable}
			<p class="bu-muted" role="status">{t('desktop.spendingActivityUnavailable')}</p>
		{:else}
			<ul>
				{#each entries as entry, index (`${entry.at}:${index}`)}
					<li>{describe(entry)}</li>
				{/each}
			</ul>
		{/if}
	</section>
{/if}
