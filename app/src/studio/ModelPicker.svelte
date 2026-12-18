<script lang="ts" generics="K extends Picker">
	// The one AI model picker: every option names its practical use, with the real model muted beside it, what it is good
	// and bad at, its price for the current job, and the Recommended and Lowest cost badges. Wording lives in modelPickers.ts.
	import { t, type WhisperKey } from 'whisper-i18n/svelte';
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
		triggerText,
		resolved,
		planned,
		fieldModel,
		placement = 'bottom-start',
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
		/** A compact trigger (e.g. one row's method and price): shown instead of the use and model, with no tip below. */
		triggerText?: string;
		/** The method an Automatic item plan resolves to, named instead of "Automatic". */
		resolved?: Method;
		/** What a choice really runs for this job when it differs from the catalog: its model, and its upside and downside
		 *  when every part of the job shares them. */
		planned?: Partial<Record<Id, { model: string; detail?: WhisperKey; con?: WhisperKey }>>;
		/** The models the job will really run when that is not the chosen option's (such as per-item choices), for the field. */
		fieldModel?: string;
		placement?: 'bottom-start' | 'top-start';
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
	// The catalog lists its Recommended choice first; a saved default is only preselected, never re-badged.
	const options = $derived(PICKERS[picker].options);
	const name = $derived(label ?? t(PICKERS[picker].title));
	const current = $derived(pickerOption(picker, value));
	// The chosen option's tradeoffs do not describe a job whose items run other choices, so that job shows none.
	const showTip = $derived(!!current && !triggerText && !fieldModel);
	const shownValue = $derived(current ? t(current.label) : t('modelPicker.price.unavailable'));
	const modelOf = (option: (typeof options)[number]) =>
		planned?.[option.id as Id]?.model ?? modelName(option, resolved);
	const detailOf = (option: (typeof options)[number]) =>
		t(planned?.[option.id as Id]?.detail ?? option.detail);
	const conOf = (option: (typeof options)[number]) =>
		t(planned?.[option.id as Id]?.con ?? option.con);
	const shownModel = $derived(fieldModel ?? (current ? modelOf(current) : String(value)));
	const cheapest = $derived(
		prices && compare
			? lowestCost(
					prices,
					options
						.filter((option) => picker !== 'itemStanding' || option.id !== 'automatic')
						.map((option) => option.id as Id)
						.filter((option) => !unavailable?.[option]),
					alike
				)
			: []
	);
	const priceOf = (option: Id) => {
		const price = prices?.[option];
		return price ? priceText(price) : '';
	};
</script>

<div class="model-field" class:has-tip={showTip}>
	<button
		{id}
		type="button"
		class="bu-action model-trigger"
		data-variant="field"
		aria-label={triggerText
			? `${name}: ${triggerText}, ${shownModel}`
			: `${name}: ${shownValue}, ${shownModel}`}
		aria-describedby={showTip ? `${menuId}-tip` : undefined}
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
		<span class="trigger-use" class:compact={!!triggerText}>{triggerText ?? shownValue}</span><span
			class="trigger-model"
			>{#each shownModel.split(/(?<=\+) | (?=\()/) as part, i (i)}{#if i}{' '}{/if}<span
					>{part}</span
				>{/each}</span
		>
		<ChevronDown size={16} aria-hidden="true" />
	</button>
	{#if showTip && current}
		<!-- The chosen option's pro and con, joined to the field so it reads as part of it, not as page text. -->
		<div class="model-tip" id={`${menuId}-tip`}>
			<span class="pro">{detailOf(current)}</span>
			<span class="con">{conOf(current)}</span>
		</div>
	{/if}
</div>
<div
	id={`${menuId}-menu`}
	class="menu model-menu bu-popover-anchor"
	data-placement={placement}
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
			{@const price = reason ? '' : priceOf(optionId)}
			{@const recommended = !reason && option.recommended}
			{@const low = cheapest.includes(optionId)}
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
					modelOf(option),
					price,
					recommended ? t('modelPicker.recommended') : '',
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
				<span class="row-use" aria-hidden="true">{t(option.label)}</span>
				<span class="row-badges" aria-hidden="true"
					>{#if recommended}<span class="badge accent">{t('modelPicker.recommended')}</span
						>{/if}{#if low}<span class="badge clean">{t('modelPicker.lowestCost')}</span>{/if}</span
				>
				<span class="row-model" aria-hidden="true">{modelOf(option)}</span>
				<span class="row-detail pro" id={`${rowId}-detail`}>{detailOf(option)}</span>
				<span class="row-price" aria-hidden="true">{price}</span>
				<span class="row-con con" id={`${rowId}-con`}>{conOf(option)}</span>
				{#if note}<span class="row-reason" id={`${rowId}-reason`}>{note}</span>{/if}
			</button>
		{/each}
	</div>
</div>

<style>
	.model-field {
		min-width: 0;
	}
	.model-trigger {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		min-height: 44px;
		padding: 8px 12px;
		text-align: start;
	}
	.has-tip .model-trigger {
		border-end-start-radius: 0;
		border-end-end-radius: 0;
	}
	.trigger-use {
		min-width: 0;
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.trigger-use.compact {
		font-weight: 400;
	}
	/* A model name such as Skeleton V3 never splits; a mixed batch still wraps between its models, and a look count goes under its model. */
	.trigger-model {
		flex: 0 3 auto;
		margin-inline-start: auto;
		color: var(--bu-muted);
		font-size: var(--fs-sm);
		text-align: end;
	}
	.trigger-model > span {
		white-space: nowrap;
	}
	.model-trigger :global(svg) {
		flex: none;
	}
	.model-tip {
		display: grid;
		gap: 2px;
		padding: 7px 12px 8px;
		border: 1px solid var(--bu-border);
		border-top: 0;
		border-end-start-radius: var(--bu-radius-control);
		border-end-end-radius: var(--bu-radius-control);
		background: var(--bu-canvas);
		font-size: var(--fs-sm);
	}
	/* A plus and a minus, not a bullet: the pair marks which line is the upside and which the downside. */
	.pro,
	.con {
		position: relative;
		padding-inline-start: 16px;
	}
	.pro {
		color: var(--text-2);
	}
	.con {
		color: var(--text-3);
	}
	.pro::before,
	.con::before {
		position: absolute;
		inset-inline-start: 0;
		width: 12px;
		text-align: center;
		font-weight: 700;
	}
	.pro::before {
		content: '+';
		color: var(--bu-success);
	}
	.con::before {
		content: '−';
		color: var(--text-3);
	}
	:global(.studio-app) .model-menu {
		width: min(520px, calc(100vw - 16px));
		container-type: inline-size;
	}
	/* Every row shares the list's columns, so badges end at one edge beside the model name on every row. */
	.model-menu .menu-surface {
		display: grid;
		grid-template-columns: 18px minmax(0, 1fr) auto auto;
		column-gap: 8px;
	}
	.model-menu .model-row {
		grid-column: 1 / -1;
		display: grid;
		grid-template-columns: subgrid;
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
		grid-column: 1;
		grid-row: 1 / span 3;
		color: var(--accent-text);
		padding-top: 2px;
	}
	.row-use {
		grid-column: 2;
		grid-row: 1;
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.model-row[aria-checked='true'] .row-use {
		color: var(--accent-text);
	}
	.row-badges {
		grid-column: 3;
		grid-row: 1;
		display: flex;
		justify-content: flex-end;
		align-items: center;
		gap: 4px;
		min-height: 20px;
	}
	.row-badges:empty {
		display: none;
	}
	.row-model,
	.row-price {
		grid-column: 4;
		color: var(--bu-muted);
		font-size: var(--fs-sm);
		text-align: end;
		white-space: nowrap;
	}
	.row-model {
		grid-row: 1;
	}
	.row-price {
		grid-row: 2;
	}
	.row-detail,
	.row-con,
	.row-reason {
		font-size: var(--fs-sm);
	}
	.row-detail {
		grid-column: 2 / 4;
		grid-row: 2;
	}
	.row-con {
		grid-column: 2 / -1;
		grid-row: 3;
	}
	.row-reason {
		grid-column: 2 / -1;
		grid-row: 4;
		color: var(--warn);
	}
	/* A narrow list keeps the whole width for the words: model, price and badges stack, still right-aligned. */
	@container (max-width: 420px) {
		.model-menu .menu-surface {
			grid-template-columns: 18px minmax(0, 1fr) auto;
		}
		.row-model,
		.row-price {
			grid-column: 3;
		}
		.row-badges {
			grid-column: 3;
			grid-row: 3 / span 2;
			flex-direction: column;
			align-items: flex-end;
			justify-content: flex-start;
			gap: 3px;
		}
		.row-detail {
			grid-column: 2;
			grid-row: 2 / span 2;
		}
		.row-con {
			grid-column: 2;
			grid-row: 4;
		}
		.row-reason {
			grid-column: 2 / -1;
			grid-row: 5;
		}
	}
</style>
