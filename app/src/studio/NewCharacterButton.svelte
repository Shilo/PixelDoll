<script lang="ts">
	import type { Snippet } from 'svelte';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { openerLabel } from './openerLabel.ts';
	import { t } from 'whisper-i18n/svelte';
	import { openNewCharacter, ui } from './state.svelte.ts';
	import { Plus, FileArchive, Grid2x2, Cloud, Brush } from './icons.ts';
	import PopoverArrow from './PopoverArrow.svelte';
	import { popoverFocus, rememberActivation } from './experience/focus.ts';
	import { syncConfigured } from '../lib/sync/config.ts';
	import { cloudSyncConnected } from './cloudSyncAttention.svelte.ts';
	import { acknowledgeCloudSyncSetup } from './cloudSyncReminder.svelte.ts';
	import { openSettings } from './settingsNavigation.svelte.ts';
	let {
		row = false,
		importTrigger,
		draw
	}: {
		row?: boolean;
		importTrigger?: Snippet<[string]>;
		/** Draw…: the open New character screen draws from its own form. */
		draw?: () => void;
	} = $props();
	const id = $props.id();
	function closeMenus() {
		document
			.querySelectorAll<HTMLElement>('[popover]:popover-open')
			.forEach((popover) => popover.hidePopover());
	}
	function choose(sheet: 'importZip' | 'importPixelLab') {
		closeMenus();
		ui.sheet = sheet;
	}
	// Characters saved on another device or in the browser arrive through Cloud Sync, so offer its setup until connected.
	function fromCloudSync(event: MouseEvent) {
		rememberActivation(event);
		closeMenus();
		acknowledgeCloudSyncSetup();
		openSettings('cloud', 'cloud-sync');
	}
</script>

{#if importTrigger}
	{@render importTrigger(id)}
	<div
		{id}
		class="menu bu-popover-anchor"
		data-placement="bottom-end"
		popover
		role="menu"
		aria-label={t('import.importCharacter')}
		ontoggle={popoverFocus}
	>
		<PopoverArrow />
		<div class="menu-surface bu-popover-surface bu-floating">
			<button
				class="row bu-action"
				data-variant="quiet"
				role="menuitem"
				data-trail="newCharacter.importZip"
				onclick={() => choose('importZip')}
				><FileArchive size={18} aria-hidden="true" /><span class="row-name"
					>{openerLabel(t('newCharacterButton.fromFile'))}</span
				><SurfaceChevron /></button
			>
			<button
				class="row bu-action"
				data-variant="quiet"
				role="menuitem"
				data-trail="newCharacter.importPixelLab"
				onclick={() => choose('importPixelLab')}
				><Grid2x2 size={18} aria-hidden="true" /><span class="row-name"
					>{openerLabel(t('newCharacterButton.fromPixelLab'))}</span
				><SurfaceChevron /></button
			>
			{#if syncConfigured() && !cloudSyncConnected()}
				<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					data-trail="newCharacter.cloudSync"
					onclick={fromCloudSync}
					><Cloud size={18} aria-hidden="true" /><span class="row-name"
						>{openerLabel(t('newCharacterButton.fromCloudSync'))}</span
					><SurfaceChevron /></button
				>
			{/if}
			{#if draw}
				<hr class="bu-separator" />
				<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					data-trail="newCharacter.draw"
					onclick={() => {
						closeMenus();
						draw();
					}}
					><Brush size={18} aria-hidden="true" /><span class="row-name"
						>{openerLabel(t('drawing.drawNew'))}</span
					><SurfaceChevron /></button
				>
			{/if}
		</div>
	</div>
{:else}
	<button
		class={['bu-action', { 'new-character-row': row, 'selection-create': !row }]}
		data-variant={row ? 'row' : 'outline'}
		aria-label={t('newCharacterButton.newCharacter')}
		title={row ? undefined : t('newCharacterButton.newCharacter')}
		data-trail="newCharacter.open"
		onclick={(event) => {
			rememberActivation(event);
			closeMenus();
			openNewCharacter();
		}}
	>
		<span class={{ 'new-character-icon': row }}
			><Plus size={row ? 24 : 16} aria-hidden="true" /></span
		><span class="new-character-label">{t('newCharacterButton.newCharacter')}</span></button
	>
{/if}

<style>
	.row > :global(svg:first-child) {
		flex: none;
	}
	:global(.phone-layout) .selection-create > span:first-child :global(svg) {
		width: 20px;
		height: 20px;
	}
</style>
