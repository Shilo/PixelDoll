<script lang="ts">
	import { t } from 'whisper-i18n/svelte';
	import { displayMessage } from '../lib/i18n.ts';
	import type { SlotIcon } from '../lib/store/manifest.ts';
	import GroupIcon from './GroupIcon.svelte';
	import { ICON_CHOICES, iconLabelMessage } from './slots.ts';

	let { value = $bindable() }: { value: SlotIcon } = $props();
</script>

<div class="field">
	<span class="label" id="slot-icon-label">{t('slotsSheet.icon')}</span>
	<div class="icon-grid" role="radiogroup" aria-labelledby="slot-icon-label">
		{#each ICON_CHOICES as icon (icon)}
			{@const name = displayMessage(iconLabelMessage(icon))}
			<button
				type="button"
				class="icon-choice bu-action"
				data-variant="outline"
				role="radio"
				aria-checked={value === icon}
				tabindex={value === icon ? 0 : -1}
				aria-label={name}
				title={name}
				onclick={() => (value = icon)}
			>
				<GroupIcon {icon} surface="choice" />
			</button>
		{/each}
	</div>
	<p class="faint small">{t('slotsSheet.iconNote')}</p>
</div>

<style>
	.icon-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(44px, 1fr));
		gap: 4px;
	}
	.icon-choice {
		display: grid;
		place-items: center;
		min-height: 44px;
		padding: 0;
	}
</style>
