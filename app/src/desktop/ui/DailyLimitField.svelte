<script module lang="ts">
	import { formatNumber } from 'svelte-whisper/svelte';

	const numberOptions = { useGrouping: false, maximumFractionDigits: 2 };

	export function formatDailyLimit(limit: number) {
		return formatNumber(limit, numberOptions);
	}

	export function parseDailyLimit(value: string): number | undefined {
		const decimal = formatDailyLimit(1.1).slice(1, -1);
		const normalized = value.trim().replace(decimal, '.');
		if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(normalized)) return;
		const limit = Number(normalized);
		if (Number.isSafeInteger(Math.round(limit * 100))) return limit;
	}
</script>

<script lang="ts">
	import { t } from 'svelte-whisper/svelte';

	let {
		value = $bindable(),
		disabled = false,
		oncommit,
		label,
		hint,
		zeroHint
	}: {
		value: string;
		disabled?: boolean;
		oncommit?: () => void;
		/** Text for a limit other than auto-approval's; `zeroHint` says what 0 means for it. */
		label?: string;
		hint?: string;
		zeroHint?: string;
	} = $props();
	const id = $props.id();
	const limit = $derived(parseDailyLimit(value));
	const invalid = $derived(limit === undefined);
</script>

<div class="daily-limit">
	<label for={id}>{label ?? t('desktop.dailyLimit')}</label>
	<div class="limit-value">
		<input
			{id}
			type="text"
			inputmode="decimal"
			class="bu-input"
			bind:value
			{disabled}
			aria-invalid={invalid}
			aria-describedby="{id}-hint"
			onblur={oncommit}
			onkeydown={(event) => {
				if (oncommit && event.key === 'Enter' && !event.isComposing) {
					event.preventDefault();
					oncommit();
				}
			}}
		/>
		<span class="bu-muted">{t('desktop.gensUnit')}</span>
	</div>
	<span id="{id}-hint" class="bu-small bu-muted">
		{invalid
			? t('desktop.invalidDailyLimit')
			: limit === 0
				? (zeroHint ?? t('desktop.noDailyLimit'))
				: (hint ?? t('desktop.dailyLimitHint'))}
	</span>
</div>

<style>
	.daily-limit {
		display: grid;
		gap: var(--bu-space-1);
		justify-items: start;
	}
	.limit-value {
		display: flex;
		align-items: center;
		gap: var(--bu-space-2);
	}
	input {
		inline-size: 8rem;
		max-inline-size: 100%;
	}
</style>
