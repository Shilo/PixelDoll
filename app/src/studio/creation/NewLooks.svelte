<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import { app } from '../../lib/app.svelte.ts';
	import { displayMessage, errorMessage } from '../../lib/i18n.ts';
	import type { StandingItemModel } from '../../lib/items/items.ts';
	import { tierDecision } from '../../lib/pixellab/plans.ts';
	import { experience } from '../experience/state.svelte.ts';
	import { formDrafts, type NewLooksDraft } from '../formDrafts.ts';
	import {
		itemVariationSlots,
		itemVariationFlashReason,
		itemVariationHandUnguided,
		itemVariationChoices,
		pickItemVariation,
		quotedLooks,
		startItemVariations,
		draftCount,
		previewScope,
		lookPose,
		type ItemVariationInput
	} from '../itemVariations.svelte.ts';
	import { itemNameFrom } from '../model.ts';
	import ModelPicker from '../ModelPicker.svelte';
	import { choiceLabel, MODEL_NAMES, priceText, standingModelPrice } from '../modelPickers.ts';
	import { openingCreationSettings } from '../creationSettings.ts';
	import type { EnhanceSpec } from '../promptEnhance.ts';
	import PromptField from '../PromptField.svelte';
	import PromptSuggestions from '../PromptSuggestions.svelte';
	import { promptSuggestions } from '../promptSuggestions.svelte.ts';
	import { notSentByChoice } from '../problemSummary.ts';
	import ItemReferencePicker from '../ItemReferencePicker.svelte';
	import ReferenceField from '../ReferenceField.svelte';
	import { shownCategories, slotLabelMessage, suggestionListOf } from '../slots.ts';
	import { busySlots, doc, leaveCreation, store, toast } from '../state.svelte.ts';
	import { isSubmitShortcut } from '../submitShortcut.ts';
	import CreationPanel from './CreationPanel.svelte';
	import CreationName from './CreationName.svelte';
	import type { CreationSection } from './creationPanel.ts';
	import ItemSlotChoices from './ItemSlotChoices.svelte';
	import { itemImportShortcut, setupItemStage } from './itemStage.svelte.ts';
	import PixelLabArtSheet from '../PixelLabArtSheet.svelte';
	import { artName, drawItem, extractItem } from '../drawing.svelte.ts';
	import PaidAction from './PaidAction.svelte';

	let { compact }: { compact: boolean } = $props();
	const createId = $props.id();
	const screen = untrack(() => experience.creation);
	const projectId = doc.id;
	const defaultModel = openingCreationSettings('items').model;
	let form: NewLooksDraft = $state(
		formDrafts.newLooks.get(projectId) ?? {
			category: '',
			name: '',
			prompt: '',
			advanced: defaultModel !== 'automatic',
			creating: false,
			referenceLoading: false
		}
	);
	untrack(() => formDrafts.newLooks.set(projectId, form));
	const manifest = $derived(store.project?.manifest);
	const slots = $derived(itemVariationSlots());
	const shown = $derived(manifest ? shownCategories(manifest, busySlots(manifest)) : []);
	const shownSlots = $derived(slots.filter(({ key }) => shown.some((slot) => slot.key === key)));
	const defaultSlot = $derived(
		shownSlots.find((slot) => slot.key === 'torso_inner') ?? shownSlots[0] ?? slots[0]
	);
	const active = $derived(slots.find((slot) => slot.key === form.category) ?? defaultSlot);
	const slot = $derived(active?.key ?? '');
	setupItemStage(() => slot);
	const suggestions = $derived(promptSuggestions(suggestionListOf(manifest, slot)));
	const handUnguided = $derived(!!slot && itemVariationHandUnguided(slot));
	let enhancing = $state(false);
	const preferredModel = $derived(form.model ?? defaultModel);
	const lookChoices = (choiceModel: StandingItemModel) =>
		slot ? itemVariationChoices(slot, !!form.reference, choiceModel) : [];
	const automaticChoices = $derived(lookChoices('automatic'));
	const flashChoices = $derived(lookChoices('pro-flash'));
	const proChoices = $derived(lookChoices('pro'));
	const automaticQuote = $derived(pickItemVariation(automaticChoices, form.count));
	const flashQuote = $derived(pickItemVariation(flashChoices, form.count));
	const proQuote = $derived(pickItemVariation(proChoices, form.count));
	const flashUnavailable = $derived(
		slot ? itemVariationFlashReason(slot, !!form.reference) : undefined
	);
	const savedModelUnavailable = $derived(
		!form.model && preferredModel === 'pro-flash' && !!flashUnavailable
	);
	const model = $derived(savedModelUnavailable ? 'automatic' : preferredModel);
	const flashReason = $derived(flashUnavailable && t(flashUnavailable));
	const choices = $derived(
		model === 'automatic' ? automaticChoices : model === 'pro-flash' ? flashChoices : proChoices
	);
	const quote = $derived(
		model === 'automatic' ? automaticQuote : model === 'pro-flash' ? flashQuote : proQuote
	);
	const choiceIndex = $derived(quote ? choices.indexOf(quote) : -1);
	// The count an untouched form makes, for the section's changed mark.
	const defaultCount = $derived(pickItemVariation(choices)?.count);
	const modelPrices = $derived({
		automatic: standingModelPrice(automaticQuote?.gens),
		'pro-flash': flashUnavailable
			? ({ kind: 'unavailable' } as const)
			: standingModelPrice(flashQuote?.gens),
		pro: standingModelPrice(proQuote?.gens)
	});
	/** Models make different numbers of looks for their price, so each one names its count. */
	const withLooks = (name: string, choice: typeof quote) => (choice ? quotedLooks(choice) : name);
	const plannedModels = $derived({
		automatic: {
			model: withLooks(MODEL_NAMES.inpaintV3, automaticQuote)
		},
		'pro-flash': {
			model: withLooks(MODEL_NAMES.proFlash, flashQuote),
			detail: 'modelPicker.itemStanding.flashLooksDetail' as const,
			con: 'modelPicker.itemStanding.flashLooksLimit' as const
		},
		pro: {
			model: withLooks(MODEL_NAMES.pro, proQuote),
			con: 'modelPicker.itemStanding.proLooksLimit' as const
		}
	});
	const referenceIssue = $derived(
		form.reference &&
			automaticQuote &&
			(form.reference.width > automaticQuote.size.w ||
				form.reference.height > automaticQuote.size.h)
			? t('itemRoute.errors.referenceNoFit')
			: ''
	);
	const tierBlocked = $derived(
		!!quote &&
			tierDecision(app.key && !app.keyRejected ? app.balance : null, { required: quote.tier })
				.kind === 'required'
	);
	const suggestedName = $derived(itemNameFrom(form.prompt) || active?.label || '');
	const input: ItemVariationInput = $derived({
		slot,
		name: form.name.trim() || suggestedName,
		prompt: form.prompt.trim(),
		model: quote?.model ?? model,
		count: quote?.count ?? 0,
		reference: form.reference && {
			base64: form.reference.base64,
			width: form.reference.width,
			height: form.reference.height
		}
	});
	const cell = $derived(manifest?.rig.cell);
	const enhanceSpec = $derived<EnhanceSpec | null>(
		cell ? { kind: 'item', width: cell.w, height: cell.h, view: manifest?.rig.view } : null
	);
	const promptLimit = 600;
	const promptId = createId + '-prompt';
	const countId = createId + '-count';
	const costId = createId + '-cost';
	const slotsId = createId + '-slots';
	let panel = $state<CreationPanel>();

	const slotName = $derived(displayMessage(slotLabelMessage(manifest, slot)));
	const sections = $derived<CreationSection[]>([
		{ id: 'describe', label: t('creation.appearance') },
		{
			id: 'slot',
			label: t('creation.slot'),
			hideHeading: true,
			changed: slot !== defaultSlot?.key
		},
		{
			id: 'looks',
			label: t('itemDrafts.previews'),
			value: quote && draftCount(quote.count),
			changed: !!quote && quote.count !== defaultCount
		},
		{
			id: 'advanced',
			label: t('common.advanced'),
			value: quote ? quotedLooks(quote) : choiceLabel('itemStanding', model),
			changed: !!form.model,
			disclosure: { open: form.advanced, ontoggle: (open) => (form.advanced = open) }
		}
	]);
	const blocker = $derived.by(() => {
		if (tierBlocked && quote)
			return {
				text: t('tierNotice.requiredTitle', { tier: quote.tier }),
				section: 'looks',
				field: countId
			};
		if (!quote)
			return automaticQuote && model === 'pro-flash'
				? { text: t('modelPicker.itemStanding.choose'), section: 'advanced' }
				: { text: t('itemRoute.errors.variantSource'), section: 'slot' };
		if (referenceIssue)
			return { text: referenceIssue, section: 'describe', field: createId + '-reference' };
		if (!input.prompt)
			return { text: t('creation.blockers.describeItem'), section: 'describe', field: promptId };
	});
	const preparing = $derived(form.creating || enhancing || form.referenceLoading);

	const enhanceScope = `item-draft-enhance:${crypto.randomUUID()}`;
	const estimate = $derived(quote ? priceText(standingModelPrice(quote.gens)) : '');

	function focusBlocker() {
		if (blocker)
			void panel?.jump(
				blocker.section,
				blocker.field ? document.getElementById(blocker.field) : undefined
			);
	}
	function inspectSlot() {
		void panel?.jump(
			'slot',
			document.getElementById(slotsId)?.querySelector<HTMLElement>('[aria-checked=true]')
		);
	}
	async function create() {
		if (!quote || preparing || blocker || experience.creation !== screen) return;
		const { category, name, prompt, count, reference } = form;
		const submittedModel = model;
		form.creating = true;
		try {
			await startItemVariations(
				input,
				quote,
				(id) => {
					// Connect or a tab handoff can admit the approved request after the form was edited.
					if (
						form.category === category &&
						form.name === name &&
						form.prompt === prompt &&
						form.count === count &&
						form.reference === reference &&
						model === submittedModel &&
						!form.referenceLoading
					)
						void created(id);
				},
				(preparing) => {
					form.creating = preparing;
				}
			);
		} catch (error) {
			// Canceled at the storage warning: the form is still here as it was, as on every creation screen.
			if (!notSentByChoice(error)) toast(errorMessage(error), { tone: 'danger', error });
		} finally {
			form.creating = false;
		}
	}
	async function created(id: string) {
		form.name = '';
		form.prompt = '';
		form.reference = undefined;
		form.count = undefined;
		form.model = undefined;
		form.advanced = defaultModel !== 'automatic';

		await tick();
		if (experience.creation !== screen) return;
		panel?.returnFocusTo(
			document.querySelector<HTMLElement>(`[data-item-draft-case="${CSS.escape(id)}"]`)
		);
		leaveCreation();
	}
	// Drawn or brought in instead of previewed: a real item for this slot, worn at once. `current`: art from PixelLab
	// still belongs to the connection it was read with.
	let pickingArt = $state(false);
	function drawArt(files: readonly File[] = [], source?: string, current?: () => boolean) {
		void drawItem(
			slot,
			form.name.trim() || artName(files, source) || itemNameFrom(form.prompt) || slotName,
			files,
			current
		);
	}
</script>

<CreationPanel
	bind:this={panel}
	{sections}
	{section}
	{compact}
	footer={receipt}
	oninspect={inspectSlot}
	importShortcut={() =>
		itemImportShortcut(
			slot,
			preparing,
			drawArt,
			() => (pickingArt = true),
			(files) =>
				void extractItem(slot, form.name.trim() || itemNameFrom(form.prompt) || slotName, files)
		)}
/>
{#if pickingArt}<PixelLabArtSheet
		onclose={() => (pickingArt = false)}
		onpick={(files, source, current) => {
			pickingArt = false;
			drawArt(files, source, current);
		}}
	/>{/if}

{#snippet section(id: string)}
	{#if id === 'slot'}
		{#if active}
			<ItemSlotChoices
				id={slotsId}
				{manifest}
				categories={slots}
				{shown}
				selected={active.key}
				disabled={form.creating}
				onselect={(key) => (form.category = key)}
			/>
		{/if}
		{#if handUnguided}<p class="muted small">{t('itemDrafts.heldNoJoints')}</p>{/if}
	{:else if id === 'describe'}
		<div class="field">
			<label class="bu-sr" for={promptId}>{t('newItem.what')}</label>
			<PromptField
				id={promptId}
				value={form.prompt}
				onvalue={(text) => (form.prompt = text)}
				spec={enhanceSpec}
				activity={{ scope: enhanceScope, label: t('create.form.enhancePrompt') }}
				bind:busy={enhancing}
				disabled={form.creating}
				maxOutput={promptLimit}
				maxlength={promptLimit}
				rows={2}
				onkeydown={(event) => {
					if (!isSubmitShortcut(event)) return;
					event.preventDefault();
					if (blocker) focusBlocker();
					else void create();
				}}
				keyshortcuts="Control+Enter Meta+Enter"
				placeholder={t('newItem.placeholder', {
					idea: suggestions[0]?.title ?? t('newItem.defaultIdea')
				})}
			/>
			<PromptSuggestions
				label={t('newItem.ideas')}
				value={form.prompt}
				{suggestions}
				onpick={(idea) => {
					if (!form.creating) form.prompt = idea.prompt;
				}}
			/>
		</div>
		<CreationName
			label={t('itemDrafts.itemName')}
			bind:value={form.name}
			placeholder={suggestedName}
			disabled={form.creating}
		/>
		{#if automaticQuote}
			<div id={createId + '-reference'} tabindex="-1">
				<ReferenceField
					bind:value={form.reference}
					bind:loading={form.referenceLoading}
					max={{ width: automaticQuote.size.w, height: automaticQuote.size.h }}
					sideBySide
					inspectColors
					hint={t('newItem.referenceHint')}
					issue={referenceIssue}
					disabled={form.creating && !form.referenceLoading}
				>
					{#snippet source(onfiles, disabled)}<ItemReferencePicker
							max={{ width: automaticQuote.size.w, height: automaticQuote.size.h }}
							{onfiles}
							{disabled}
						/>{/snippet}
				</ReferenceField>
			</div>
		{/if}
	{:else if id === 'looks'}
		<p class="muted small">{t('itemDrafts.newLooksDescription')}</p>
		{#if quote}
			<div class="field">
				<label class="bu-sr" for={countId}>{t('itemDrafts.quantity')}</label>
				<input
					id={countId}
					class="bu-range draft-count"
					type="range"
					min={0}
					max={choices.length - 1}
					step={1}
					value={choiceIndex}
					aria-valuetext={formatNumber(quote.count)}
					aria-describedby={costId}
					disabled={form.creating || choices.length < 2}
					oninput={(event) => (form.count = choices[event.currentTarget.valueAsNumber]?.count)}
				/>
			</div>
			<span id={costId} class="sr">{estimate}</span>
			<p class="muted small">
				{t('itemDrafts.sourcePose', { pose: lookPose(quote.key) })}
			</p>
		{/if}
	{:else}
		{#if savedModelUnavailable}
			<p class="muted small" role="status">
				{t('creationSettings.fallback', {
					setting: t('modelPicker.title'),
					value: t('modelPicker.itemStanding.automatic')
				})}
			</p>
		{/if}
		{#if automaticQuote && !quote && model === 'pro-flash'}
			<p class="muted small" role="status">
				{flashReason}
				{t('modelPicker.itemStanding.choose')}
			</p>
		{/if}
		<div class="field">
			<label class="label" for={createId + '-model'}>{t('modelPicker.title')}</label>
			<ModelPicker
				picker="itemStanding"
				placement="top-start"
				id={createId + '-model'}
				value={model}
				prices={modelPrices}
				planned={plannedModels}
				compare={flashQuote?.count === proQuote?.count}
				unavailable={{ 'pro-flash': flashReason }}
				disabled={form.creating}
				onpick={(next) => (form.model = next)}
			/>
		</div>
	{/if}
{/snippet}

{#snippet receipt()}
	<PaidAction
		recap={[{ text: slotName, onclick: inspectSlot }]}
		scope={[
			...(compact && blocker ? [slotName] : []),
			...(quote && !blocker
				? previewScope(quote)
				: [
						...(quote ? [quotedLooks(quote)] : []),
						...(model === 'automatic' || quote ? [] : [choiceLabel('itemStanding', model)])
					])
		]}
		blocker={blocker?.text}
		caution={form.reference ? t('itemDrafts.referenceSent') : undefined}
		label={form.creating ? t('common.preparing') : t('itemDrafts.generate')}
		estimate={quote && !form.creating ? estimate : undefined}
		busy={preparing}
		{compact}
		onpress={create}
		onblocked={focusBlocker}
	/>
{/snippet}

<style>
	p {
		margin: 0;
	}
	.draft-count {
		min-height: 44px;
		margin: 0;
	}
</style>
