<script lang="ts">
	// Mount settings' Mount row: what the open character rides. The test saddle, or any saved character, the open one
	// included (characterMount.ts). The choice saves with the character (Rig.mount), so its exports carry the pair.
	import { t } from 'whisper-i18n/svelte';
	import { Check, ChevronDown, PawPrint } from './icons.ts';
	import PopoverArrow from './PopoverArrow.svelte';
	import SettingsItemButton from './SettingsItemButton.svelte';
	import CharacterThumb from './experience/CharacterThumb.svelte';
	import { navigateMenu, popoverFocus } from './experience/focus.ts';

	let {
		selected,
		characters,
		ownId,
		saddle,
		onselect
	}: {
		/** The linked character's ID, or '' for the test saddle. */
		selected: string;
		characters: readonly { id: string; name: string }[];
		/** The open character: listed first, as riding itself. */
		ownId: string;
		/** Whether the open character can ride the test saddle; without a mount, one that cannot rides nothing. */
		saddle: boolean;
		onselect: (id: string) => void;
	} = $props();

	const menuId = $props.id();
	let menu: HTMLDivElement;
	let expanded = $state(false);
	const ordered = $derived([
		...characters.filter((entry) => entry.id === ownId),
		...characters.filter((entry) => entry.id !== ownId)
	]);
	const unlinked = $derived(saddle ? t('toolbar.testSaddle') : t('common.none'));
	const value = $derived(
		selected
			? (characters.find((entry) => entry.id === selected)?.name ?? t('toolbar.mountMissing'))
			: unlinked
	);
</script>

<SettingsItemButton
	aria-label={`${t('toolbar.mount')}: ${value}`}
	data-setting="mount-character"
	data-trail="mountPicker.open"
	value={selected}
	aria-haspopup="menu"
	aria-expanded={expanded}
	popovertarget={menuId}
	onkeydown={(event) => {
		if (!expanded && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
			event.preventDefault();
			menu.showPopover({ source: event.currentTarget });
		}
	}}
>
	<PawPrint size={18} aria-hidden="true" />
	<span class="row-name">{t('toolbar.mount')}</span>
	<span class="faint small mount-value">{value}</span>
	<ChevronDown size={16} aria-hidden="true" />
</SettingsItemButton>
<div
	id={menuId}
	class="menu mount-menu bu-popover-anchor"
	data-placement="bottom-end"
	popover
	role="menu"
	aria-label={t('toolbar.mount')}
	tabindex={-1}
	bind:this={menu}
	ontoggle={(event) => {
		expanded = event.newState === 'open';
		popoverFocus(event);
	}}
	onkeydown={(event) => {
		if (event.key === 'Tab')
			requestAnimationFrame(() => {
				if (menu.matches(':popover-open')) menu.hidePopover();
			});
		navigateMenu(menu, event);
	}}
>
	<PopoverArrow />
	<div class="menu-surface bu-popover-surface bu-floating">
		{@render option('', unlinked)}
		{#if ordered.length}
			<hr class="bu-separator" />
			<div role="group" aria-label={t('experience.yourCharacters')}>
				<div class="menu-sec" aria-hidden="true">{t('experience.yourCharacters')}</div>
				{#each ordered as entry (entry.id)}
					{@render option(
						entry.id,
						entry.id === ownId ? t('toolbar.mountItself', { name: entry.name }) : entry.name
					)}
				{/each}
			</div>
		{/if}
	</div>
</div>

{#snippet option(id: string, name: string)}
	<button
		type="button"
		class="row mount-row bu-action"
		data-variant="quiet"
		role="menuitemradio"
		aria-checked={selected === id}
		data-trail="mountPicker.pick"
		value={id}
		tabindex={-1}
		onclick={() => {
			if (selected !== id) onselect(id);
			menu.hidePopover();
		}}
	>
		<span class="mount-art" aria-hidden="true">
			{#if id && expanded}<CharacterThumb {id} {name} size={32} />{:else if !id && saddle}<PawPrint
					size={18}
				/>{/if}
		</span>
		<span class="mount-name">{name}</span>
		{#if selected === id}<Check size={16} aria-hidden="true" />{/if}
	</button>
{/snippet}

<style>
	.mount-value {
		margin-inline-start: auto;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: 50%;
	}
	.mount-menu .menu-surface {
		max-height: min(60vh, 420px);
		overflow-y: auto;
		min-width: 220px;
	}
	.mount-row {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 44px;
	}
	.mount-art {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		flex: none;
	}
	.mount-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		text-align: start;
	}
</style>
