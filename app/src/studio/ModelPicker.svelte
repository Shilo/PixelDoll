<script lang="ts" generics="K extends Picker">
	// The one AI model picker: every option names its practical use, with the real model muted beside it, what it is good
	// and bad at, its price for the current job, and the Recommended and Lowest cost badges. Wording lives in modelPickers.ts.
	import { t } from 'svelte-whisper';
	import type { Method } from '../lib/items/items.ts';
	import { Check, ChevronDown } from './icons.ts';
	import PopoverArrow from './PopoverArrow.svelte';
	import { navigateMenu, popoverFocus } from './experience/focus.ts';
	import {
		PICKERS,
		lowestCost,
		modelName,
		pickerOption,
		priceText,
		type OptionPrice,
		type Picker,
		type PickerChoices
	} from './modelPickers.ts';

	type Id = PickerChoices[K];
	let {
		picker,
		value,
		id,
		label,
		prices,
		unavailable,
		cautions,
		resolved,
		alike = false,
		compare = true,
		disabled = false,
		onopen,
		onclose,
		onpick
	}: {
		picker: K;
		value: Id;
		/** The trigger's id, for a visible <label for>. */
		id?: string;
		/** The field's name, read with the choice; defaults to the picker's title. */
		label?: string;
		/** Each choice's price for the current job; omitted where the place has no job to price. */
		prices?: Partial<Record<Id, OptionPrice>>;
		/** Choices this job cannot take, with the reason shown under them. */
		unavailable?: Partial<Record<Id, string>>;
		/** Choices the draft does not fit yet, with what to change; they stay selectable so the draft can be fixed after. */
		cautions?: Partial<Record<Id, string>>;
		/** The method an Automatic item plan resolves to, named instead of "Automatic". */
		resolved?: Method;
		/** Every price range widens for the same possible extras, so Lowest cost may compare their ends pairwise. */
		alike?: boolean;
		/** False when the choices would not do the same work for this job, so no price is called the lowest. */
		compare?: boolean;
		disabled?: boolean;
		/** The list is about to open: start any pricing it needs. */
		onopen?: () => void;
		/** The list closed: stop pricing that only the list shows. */
		onclose?: () => void;
		onpick: (id: Id) => void;
	} = $props();

	const menuId = $props.id();
	let menu: HTMLDivElement;
	let expanded = $state(false);
	const options = $derived(PICKERS[picker].options);
	const name = $derived(label ?? t(PICKERS[picker].title));
	const current = $derived(pickerOption(picker, value));
	const shownValue = $derived(current ? t(current.label) : t('modelPicker.price.unavailable'));
	const shownModel = $derived(current ? modelName(current, resolved) : String(value));
	const cheapest = $derived(
		prices && compare
			? lowestCost(
					prices,
					options.map((option) => option.id as Id).filter((option) => !unavailable?.[option]),
					alike
				)
			: undefined
	);
	const priceOf = (option: Id) => {
		const price = prices?.[option];
		return price ? priceText(price) : '';
	};
</script>

<button
	{id}
	type="button"
	class="bu-action model-trigger"
	data-variant="field"
	aria-label={`${name}: ${shownValue}, ${shownModel}`}
	aria-haspopup="menu"
	aria-expanded={expanded}
	popovertarget={`${menuId}-menu`}
	{disabled}
	{value}
	onkeydown={(event) => {
		if (!expanded && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
			event.preventDefault();
			menu.showPopover({ source: event.currentTarget });
		}
	}}
>
	<span class="trigger-use">{shownValue}</span>
	<span class="trigger-model">{shownModel}</span>
	<ChevronDown size={16} aria-hidden="true" />
</button>
<div
	id={`${menuId}-menu`}
	class="menu model-menu bu-popover-anchor"
	data-placement="bottom-start"
	popover
	role="menu"
	aria-label={name}
	tabindex={-1}
	bind:this={menu}
	ontoggle={(event) => {
		expanded = event.newState === 'open';
		if (expanded) onopen?.();
		else onclose?.();
		popoverFocus(event);
	}}
	onkeydown={(event) => {
		if (event.key === 'Tab') {
			requestAnimationFrame(() => {
				if (menu.matches(':popover-open')) menu.hidePopover();
			});
		}
		navigateMenu(menu, event);
	}}
>
	<PopoverArrow />
	<div class="menu-surface bu-popover-surface bu-floating">
		{#each options as option, index (option.id)}
			{@const optionId = option.id as Id}
			{@const reason = unavailable?.[optionId]}
			{@const note = reason ?? cautions?.[optionId]}
			{@const price = priceOf(optionId)}
			{@const low = cheapest === optionId}
			{@const rowId = `${menuId}-${index}`}
			<button
				type="button"
				class="row model-row bu-action"
				data-variant="quiet"
				role="menuitemradio"
				aria-checked={value === optionId}
				aria-disabled={reason ? 'true' : undefined}
				aria-label={[
					t(option.label),
					modelName(option, resolved),
					price,
					option.recommended ? t('modelPicker.recommended') : '',
					low ? t('modelPicker.lowestCost') : ''
				]
					.filter(Boolean)
					.join(', ')}
				aria-describedby={`${rowId}-detail ${rowId}-con${note ? ` ${rowId}-reason` : ''}`}
				value={optionId}
				tabindex={-1}
				onclick={() => {
					if (reason) return;
					if (value !== optionId) onpick(optionId);
					menu.hidePopover();
				}}
			>
				<span class="row-check" aria-hidden="true"
					>{#if value === optionId}<Check size={16} />{/if}</span
				>
				<span class="row-head" aria-hidden="true"
					><span class="row-use">{t(option.label)}</span>{#if option.recommended}<span
							class="badge accent">{t('modelPicker.recommended')}</span
						>{/if}{#if low}<span class="badge clean">{t('modelPicker.lowestCost')}</span>{/if}</span
				>
				<span class="row-model" aria-hidden="true">{modelName(option, resolved)}</span>
				<span class="row-detail" id={`${rowId}-detail`}>{t(option.detail)}</span>
				<span class="row-price" aria-hidden="true">{price}</span>
				<span class="row-con" id={`${rowId}-con`}>{t(option.con)}</span>
				{#if note}<span class="row-reason" id={`${rowId}-reason`}>{note}</span>{/if}
			</button>
		{/each}
	</div>
</div>

<style>
	.model-trigger {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		min-height: 44px;
		padding: 8px 12px;
		text-align: start;
	}
	.trigger-use {
		min-width: 0;
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.trigger-model {
		margin-inline-start: auto;
		color: var(--bu-muted);
		font-size: var(--fs-sm);
		text-align: end;
	}
	.model-trigger :global(svg) {
		flex: none;
	}
	:global(.studio-app) .model-menu {
		width: min(460px, calc(100vw - 16px));
	}
	.model-menu .model-row {
		display: grid;
		grid-template-columns: 18px minmax(0, 1fr) auto;
		column-gap: 8px;
		row-gap: 1px;
		align-items: start;
		height: auto;
		min-height: 44px;
		padding: 8px;
		text-align: start;
		white-space: normal;
	}
	.model-row[aria-disabled='true'] {
		opacity: 0.55;
		cursor: not-allowed;
	}
	.row-check {
		grid-row: 1 / span 3;
		color: var(--accent-text);
		padding-top: 2px;
	}
	.row-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 6px;
		min-width: 0;
	}
	.row-use {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.model-row[aria-checked='true'] .row-use {
		color: var(--accent-text);
	}
	.row-model,
	.row-price {
		color: var(--bu-muted);
		font-size: var(--fs-sm);
		text-align: end;
		white-space: nowrap;
	}
	.row-detail,
	.row-con,
	.row-reason {
		grid-column: 2;
		font-size: var(--fs-sm);
	}
	.row-detail {
		color: var(--text-2);
	}
	.row-con {
		color: var(--text-3);
	}
	.row-reason {
		color: var(--warn);
	}
	.row-price {
		grid-row: 2;
		grid-column: 3;
	}
	/* On a phone the model and price move under the use, so long names and prices never squeeze it. */
	@media (max-width: 420px) {
		.model-menu .model-row {
			grid-template-columns: 18px minmax(0, 1fr);
		}
		.row-model,
		.row-price {
			grid-column: 2;
			grid-row: auto;
			text-align: start;
		}
		.row-model {
			order: 1;
		}
		.row-detail,
		.row-con,
		.row-reason {
			order: 2;
		}
		.row-price {
			order: 3;
		}
	}
</style>
