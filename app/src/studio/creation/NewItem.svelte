<script lang="ts">
	// New item, a creation screen: Slot, Describe, Color and Advanced (fit method, model). The stage
	// stands on the standing pose (items are drawn standing first) through the presentation override, with corner brackets
	// on the chosen slot. The input stays in formDrafts.item when the screen is left (Back, Escape, browser Back, Connect) and
	// comes back when it opens again from the same place for the same character. Making it returns to the Wardrobe, where
	// the item shows its generating tile.
	import { untrack } from 'svelte';
	import { formatNumber, getLocale, t } from 'whisper-i18n/svelte';
	import { intl } from 'whisper-i18n';
	import CreationPanel from './CreationPanel.svelte';
	import CreationName from './CreationName.svelte';
	import PaidAction from './PaidAction.svelte';
	import { itemImportShortcut, setupItemStage } from './itemStage.svelte.ts';
	import PixelLabArtSheet from '../PixelLabArtSheet.svelte';
	import { artName, drawItem, extractItem } from '../drawing.svelte.ts';
	import type { CreationSection } from './creationPanel.ts';
	import { afterRiskAnswer } from '../storageRisk.svelte.ts';
	import PromptField from '../PromptField.svelte';
	import PromptSuggestions from '../PromptSuggestions.svelte';
	import ItemReferencePicker from '../ItemReferencePicker.svelte';
	import ReferenceField from '../ReferenceField.svelte';
	import TierNotice from '../TierNotice.svelte';
	import ItemSlotChoices from './ItemSlotChoices.svelte';
	import PoseIssues from '../PoseIssues.svelte';
	import ModelPicker from '../ModelPicker.svelte';
	import SurfaceChevron from '../SurfaceChevron.svelte';
	import { default as ApiPeek } from '../ApiPeek.svelte';
	import { promptSuggestions } from '../promptSuggestions.svelte.ts';
	import type { EnhanceSpec } from '../promptEnhance.ts';
	import { openerLabel } from '../openerLabel.ts';
	import { app, getKeyRevision } from '../../lib/app.svelte.ts';
	import { tierDecision } from '../../lib/pixellab/plans.ts';
	import { itemPlan } from '../apiPlans.ts';
	import { formDrafts, keepOnceChanged } from '../formDrafts.ts';
	import { itemNameFrom, mirroredHandsNote, namesOffHandItem } from '../model.ts';
	import {
		baseClothesNote,
		categories,
		profileOf,
		shownCategories,
		slotDef,
		slotLabelMessage,
		suggestionListOf
	} from '../slots.ts';
	import type { Manifest } from '../../lib/store/manifest.ts';
	import { handSide } from '../../lib/compose/compose.ts';
	import { referenceKey } from '../../lib/image/chroma.ts';
	import { itemMethod, itemRoute, newItemSpec, type NewItemInput } from '../itemRoute.ts';
	import { openingCreationSettings } from '../creationSettings.ts';
	import { choiceLabel, MODEL_NAMES, standingModelPrice } from '../modelPickers.ts';
	import { quoteItemJoints, type ItemJointQuote } from '../itemJointFit.ts';
	import { closeCreation, experience, openCreation } from '../experience/state.svelte.ts';
	import {
		ui,
		doc,
		store,
		isDemo,
		startItem,
		wearDraft,
		gens as itemGenerations,
		withKey,
		generationPurchase,
		copyDemo,
		busySlots,
		openProject,
		openNewItem,
		openNewCharacter,
		toast
	} from '../state.svelte.ts';
	import { readReference, referenceFile } from '../../lib/image/reference.ts';
	import { SWATCHES } from '../../lib/dress/dress.ts';
	import { reviewItemStanding, type RigCtx } from '../../lib/items/run.ts';
	import { padOf, type Method } from '../../lib/items/items.ts';
	import { Info, Sparkles } from '../icons.ts';
	import { displayDirectionInSentence } from '../displayDirection.ts';
	import { displaySwatch } from '../displaySwatch.ts';
	import { displayError, displayMessage, errorMessage } from '../../lib/i18n.ts';
	import { message } from '../../lib/message.ts';
	import { isSubmitShortcut } from '../submitShortcut.ts';

	let { compact }: { compact: boolean } = $props();

	const formId = $props.id();
	const projectId = doc.id;
	const screen = untrack(() => experience.creation);
	// Read once: what opened New item (a slot's plus, Redraw, Make copy for self, an import's Make new).
	const opened = untrack(() => ui.newItem);
	const saved =
		formDrafts.item?.projectId === projectId &&
		formDrafts.item.sourceGroup === opened.group &&
		formDrafts.item.sourcePrompt === opened.prompt &&
		formDrafts.item.sourceItem === opened.supersedes?.id &&
		formDrafts.item.referenceItemId === opened.referenceItemId
			? formDrafts.item
			: undefined;
	const m = $derived(doc.id === projectId ? store.project?.manifest : undefined);
	// Every category of this character is offered; Not shown ones come last and are shown once an item starts there.
	const all = $derived(m ? categories(m) : []);
	const shown = $derived(m ? shownCategories(m, busySlots(m)) : []);
	const requested = saved?.slot ?? opened.group;
	let group = $state(
		untrack(() => (all.some((c) => c.key === requested) ? requested : (shown[0]?.key ?? 'head')))
	);
	// One category is one slot.
	const slot = $derived(group);
	let prompt = $state(saved?.prompt ?? opened.prompt);
	let color = $state(saved?.color ?? '');
	let name = $state(saved?.name ?? (opened.supersedes ? '' : opened.name));
	let methodChoice = $state<Method | undefined>(saved?.method);
	const savedModel = openingCreationSettings('items').model;
	let modelChoice = $state(saved?.model);
	// A model other than Automatic changes the price, so Advanced opens with it in view.
	let advanced = $state(
		saved?.advanced ?? (!!saved?.method || (saved?.model ?? savedModel) !== 'automatic')
	);
	let busy = $state(false);
	let reference = $state(saved?.reference);
	let referenceLoading = $state(false);
	// Kept for this session once it differs from how it opened, the attached first frame included.
	const keep = keepOnceChanged(!!saved);
	// Make copy for self opens with the item's first frame attached, read like a picked file so it is sized for this
	// item's canvas.
	const referenceFrom = !saved || saved.referencePending ? opened.referenceFrom : undefined;
	/** Redraw: the item this one replaces once kept, while it stays in the same category. */
	const supersedes = opened.supersedes;
	const supersedeSlot = opened.slot;
	const redrawRoute = opened.redrawRoute;
	const wearNew = opened.wear;
	if (referenceFrom) {
		referenceLoading = true;
		void (async () => {
			try {
				const filename = supersedes?.name || untrack(() => name) || 'reference';
				reference = await readReference(
					await referenceFile(referenceFrom, filename),
					untrack(() => referenceMax),
					true
				);
			} catch (error) {
				toast(errorMessage(error), { tone: 'danger', error });
			} finally {
				referenceLoading = false;
				keep.settle();
			}
		})();
	}

	// Kept for this session: Back, Connect and every other way out leave the input as it is.
	let draft: typeof formDrafts.item;
	$effect(() => {
		draft = {
			projectId,
			sourceGroup: opened.group,
			sourcePrompt: opened.prompt,
			...(opened.supersedes ? { sourceItem: opened.supersedes.id } : {}),
			...(opened.referenceItemId ? { referenceItemId: opened.referenceItemId } : {}),
			slot,
			prompt,
			color,
			name,
			...(methodChoice ? { method: methodChoice } : {}),
			...(modelChoice ? { model: modelChoice } : {}),
			...(reference ? { reference } : {}),
			...(referenceFrom && referenceLoading && !reference ? { referencePending: true } : {}),
			advanced
		};
		if (keep(draft)) formDrafts.item = draft;
	});

	setupItemStage(() => slot);
	const slotName = (key: string) => displayMessage(slotLabelMessage(m, key));

	const suggestions = $derived(promptSuggestions(suggestionListOf(m, group)));
	const fullPrompt = $derived(`${prompt.trim()}${color ? `, ${color} colored` : ''}`);
	const suggestedName = $derived(itemNameFrom(prompt) || t('newItem.title'));
	const replacing = $derived(supersedes && slot === supersedeSlot ? supersedes : undefined);
	const input = $derived({
		name: replacing?.name ?? (name.trim() || suggestedName),
		slot,
		prompt: fullPrompt,
		...(replacing ? { supersedes: replacing.id } : {}),
		...(reference
			? {
					reference: { base64: reference.base64, width: reference.width, height: reference.height }
				}
			: {}),
		...(reference?.keyCollisions ? { key: referenceKey(fullPrompt, reference.keyCollisions) } : {})
	});
	const rec = $derived(store.exportRecord?.id === projectId ? store.exportRecord : undefined);
	const context = $derived<RigCtx | null>(
		store.project && rec && doc.id === projectId
			? { rec: { ...rec, manifest: store.project.manifest }, project: store.project }
			: null
	);
	const automatic = $derived.by(() => {
		if (!context) return null;
		try {
			return itemMethod(context, newItemSpec(context, input));
		} catch {
			return null;
		}
	});
	const canFit = $derived.by(() => {
		if (!context) return false;
		try {
			return itemMethod(context, { ...newItemSpec(context, input), method: 'skel' }) === 'skel';
		} catch {
			return false;
		}
	});
	const requestedMethod = $derived(
		methodChoice ??
			(replacing && redrawRoute === 'ea2-anchor'
				? 'anchor'
				: replacing && redrawRoute === 'skeleton-pose'
					? 'skel'
					: undefined)
	);
	const plannedInput = $derived<NewItemInput>({
		...input,
		...(requestedMethod ? { method: requestedMethod } : {})
	});
	function modelPlan(choice: NewItemInput['model']) {
		try {
			return {
				plan: context
					? itemRoute.plan(context.rec.manifest.rig, context, { ...plannedInput, model: choice })
					: null,
				error: ''
			};
		} catch (error) {
			return { plan: null, error: displayError(error) };
		}
	}
	const automaticRoute = $derived(modelPlan('automatic'));
	const flash = $derived(modelPlan('pro-flash'));
	const pro = $derived(modelPlan('pro'));
	const savedModelUnavailable = $derived(!modelChoice && savedModel === 'pro-flash' && !flash.plan);
	const model = $derived(modelChoice ?? (savedModelUnavailable ? 'automatic' : savedModel));
	const planned = $derived(
		model === 'automatic' ? automaticRoute : model === 'pro-flash' ? flash : pro
	);
	const plan = $derived(planned.plan);
	const automaticModel = $derived(
		automaticRoute.plan &&
			(automaticRoute.plan.model === 'pro-flash' ? MODEL_NAMES.proFlash : MODEL_NAMES.pro)
	);
	// The standing joints some fits need are measured for a price, read without spending: the estimate waits for it.
	const jointHashes = $derived(plan?.jointViews.map(({ hash }) => hash).join(',') ?? '');
	let jointQuote = $state.raw<{ hashes: string; quote?: ItemJointQuote; error?: unknown }>();
	$effect(() => {
		const project = store.project;
		const hashes = jointHashes;
		if (!project || !hashes) return;
		let obsolete = false;
		void quoteItemJoints(
			project,
			hashes.split(',') as ItemJointQuote['checks'][number]['hash'][]
		).then(
			(quote) => {
				if (!obsolete) jointQuote = { hashes, quote };
			},
			(error: unknown) => {
				if (!obsolete) jointQuote = { hashes, error };
			}
		);
		return () => {
			obsolete = true;
			jointQuote = undefined;
		};
	});
	const joints = $derived(
		jointHashes && jointQuote?.hashes === jointHashes ? jointQuote : undefined
	);
	function priceFor(candidate: typeof plan) {
		if (candidate?.jointViews.length && !joints?.quote) return { kind: 'pending' } as const;
		return standingModelPrice(
			candidate ? +(candidate.gens + (joints?.quote?.generations ?? 0)).toFixed(2) : undefined
		);
	}
	const modelPrices = $derived({
		automatic: priceFor(automaticRoute.plan),
		'pro-flash': priceFor(flash.plan),
		pro: priceFor(pro.plan)
	});
	const jointsStopped = $derived(joints?.quote?.checks.some(({ status }) => status === 'stopped'));
	const gens = $derived(
		plan && (!jointHashes || joints?.quote)
			? +(plan.gens + (joints?.quote?.generations ?? 0)).toFixed(2)
			: undefined
	);
	const minimumTier = $derived(plan?.minimumTier ?? 0);
	const tierBlocked = $derived(
		tierDecision(app.balance, { required: minimumTier }).kind === 'required'
	);
	const referenceMax = $derived.by(() => {
		if (!m) return { width: 256, height: 256 };
		const pad = padOf(
			slotDef(m, slot) ?? slot,
			plan?.method ?? requestedMethod ?? automatic ?? undefined,
			m.rig.cell
		);
		return {
			width: Math.min(256, m.rig.cell.w + 2 * pad),
			height: Math.min(256, m.rig.cell.h + 2 * pad)
		};
	});
	// Items are drawn on their own transparent canvas, so Enhance describes them at that canvas size.
	const ITEM_PROMPT_MAX = 600;
	const enhanceSpec = $derived<EnhanceSpec>({
		kind: 'item',
		width: referenceMax.width,
		height: referenceMax.height,
		view: m?.rig.view
	});
	const enhanceScope = `item-enhance:${projectId}:${crypto.randomUUID()}`;
	// The hand a held category uses, from its own definition (a built-in that holds nothing yet uses its catalog default).
	const side = $derived.by(() => {
		const def = slotDef(m, group);
		return def ? handSide({ slots: [def] } as Manifest, group) : undefined;
	});
	const offHandHint = $derived(group === 'main_hand' && namesOffHandItem(prompt));
	const clothesNote = $derived(
		m && profileOf(m, group) === 'underwear'
			? baseClothesNote((rec as { character?: { looks?: string } } | null)?.character?.looks)
			: ''
	);
	const handNote = $derived(
		m
			? mirroredHandsNote(m.rig, t, displayDirectionInSentence, (parts) =>
					intl('ListFormat', undefined, getLocale()).format(parts)
				)
			: ''
	);

	// What blocks the action, and the control pressing it moves focus to.
	const blocker = $derived.by((): { text: string; field: () => HTMLElement | null } | undefined => {
		if (!prompt.trim())
			return { text: t('creation.blockers.describeItem'), field: () => promptField() };
		if (planned.error || joints?.error || jointsStopped)
			return {
				text:
					planned.error ||
					(joints?.error ? displayError(joints.error) : t('newItem.jointsUnavailable')),
				field: () => document.getElementById(`${formId}-method`)
			};
	});
	const promptField = () => document.getElementById(`${formId}-prompt`);
	const canMake = $derived(
		!blocker && !busy && !referenceLoading && !!plan?.calls && gens !== undefined && !tierBlocked
	);

	/** The item is under way: back to the Wardrobe, where its tile shows it generating. */
	async function make(i: NewItemInput, consent: NonNullable<Parameters<typeof startItem>[1]>) {
		if (busy || experience.creation !== screen) return;
		busy = true;
		formDrafts.item = draft;
		closeCreation();
		// Failed to start: New item opens again with the input as it was.
		const reopen = () => {
			if (
				formDrafts.item === draft &&
				doc.id === consent.projectId &&
				!ui.sheet &&
				experience.screen === 'studio'
			)
				openCreation('item', consent.projectId);
		};
		try {
			const id = await startItem(i, {
				...consent,
				keyRevision: consent.keyRevision ?? getKeyRevision()
			});
			if (!id) return reopen();
			if (formDrafts.item === draft) delete formDrafts.item;
			// Started from Wardrobe's Equipped: the new item goes on as it generates, unless its slot already wears a
			// draft (this one, worn meanwhile, or another chosen since).
			const started = itemGenerations.find((g) => g.draft.spec.id === id)?.draft.spec.slot;
			if (doc.id === consent.projectId) {
				if (wearNew && started && !doc.drafts[started]) wearDraft(id);
				if (experience.screen === 'studio') ui.tab = 'wardrobe';
				ui.tryOnCharacter = '';
			}
			if (plan)
				toast(
					message('creation.itemStarted', { name: i.name, minutes: formatNumber(plan.minutes) }),
					{
						action: async () => {
							if (doc.id !== consent.projectId) await openProject(consent.projectId);
							if (doc.id === consent.projectId) openNewItem(i.slot);
						},
						actionLabel: message('creation.makeAnother')
					}
				);
		} catch (error) {
			toast(errorMessage(error), { tone: 'danger', error });
			reopen();
		} finally {
			busy = false;
		}
	}
	function press() {
		if (!canMake || !plan || !m || !context || gens === undefined) return;
		const approved = plannedInput;
		const i = { ...$state.snapshot(approved), method: plan.method, model };
		let standingInputs: ReturnType<typeof reviewItemStanding>;
		try {
			standingInputs = reviewItemStanding(context.rec, {
				...newItemSpec(context, i),
				method: i.method
			});
		} catch (error) {
			toast(errorMessage(error), { tone: 'danger', error });
			return;
		}
		const consent = {
			projectId,
			gens,
			standingInputs,
			rig: JSON.stringify(m.rig),
			...(app.key && !app.keyRejected ? { keyRevision: getKeyRevision() } : {}),
			...(joints?.quote ? { joints: joints.quote } : {})
		};
		// Connect opens over this screen and runs the item with this price once connected.
		withKey(
			() => {
				if (experience.creation !== screen) return;
				if (
					plannedInput !== approved ||
					referenceLoading ||
					gens !== consent.gens ||
					plan?.method !== i.method ||
					model !== i.model
				) {
					toast(message('stateGeneration.changed'), { tone: 'warning', report: false });
					return;
				}
				afterRiskAnswer(() => void make(i, consent));
			},
			plan.minimumTier,
			{
				...generationPurchase(i.name, gens),
				scope: [
					slotName(slot),
					t('costSheet.standingOnly'),
					...(model === 'automatic' ? [] : [choiceLabel('itemStanding', model)])
				].join(' · '),
				includesReference: !!reference
			}
		);
	}
	/** The demo's editable copy opens, and New item starts again for it. */
	async function useCopy() {
		busy = true;
		try {
			let openedFromHere = false;
			const id = await copyDemo(() => (openedFromHere = experience.creation === screen));
			if (openedFromHere && doc.id === id && experience.screen === 'studio' && !ui.sheet)
				openCreation('item', id);
		} finally {
			busy = false;
		}
	}

	const sections = $derived<CreationSection[]>([
		{ id: 'describe', label: t('creation.appearance') },
		{
			id: 'slot',
			label: t('creation.slot'),
			hideHeading: true,
			changed: group !== opened.group
		},
		{
			id: 'color',
			label: t('creation.color'),
			value: color ? displaySwatch(color) : undefined,
			changed: !!color
		},
		{
			id: 'advanced',
			label: t('common.advanced'),
			value: t('creation.values', {
				first: choiceLabel('itemStanding', model),
				second: t(
					(requestedMethod ?? automatic ?? 'anchor') === 'skel'
						? 'newItem.skeleton'
						: 'newItem.direct'
				)
			}),
			changed: !!methodChoice || !!modelChoice,
			disclosure: { open: advanced, ontoggle: (open) => (advanced = open) }
		}
	]);
	let panel = $state<CreationPanel>();
	const checkedSlot = () =>
		document.querySelector<HTMLElement>(`#${CSS.escape(formId)}-slots [aria-checked=true]`);
	// Drawn or brought in instead of generated: a real item for this slot, worn at once. `current`: art from PixelLab
	// still belongs to the connection it was read with.
	let pickingArt = $state(false);
	function drawArt(files: readonly File[] = [], source?: string, current?: () => boolean) {
		void drawItem(
			group,
			name.trim() || artName(files, source) || itemNameFrom(prompt) || slotName(group),
			files,
			current
		);
	}
	const checkedColor = () =>
		document.querySelector<HTMLElement>(`#${CSS.escape(formId)}-colors [aria-checked=true]`);
</script>

{#if isDemo()}
	<CreationPanel sections={[]} {section} gate={demoGate} />
{:else}
	<CreationPanel
		oninspect={() => void panel?.jump('slot', checkedSlot())}
		importShortcut={() =>
			itemImportShortcut(
				group,
				busy,
				drawArt,
				() => (pickingArt = true),
				(files) =>
					void extractItem(group, name.trim() || itemNameFrom(prompt) || slotName(group), files)
			)}
		bind:this={panel}
		{sections}
		{section}
		footer={receipt}
		{compact}
	/>
{/if}
{#if pickingArt}<PixelLabArtSheet
		onclose={() => (pickingArt = false)}
		onpick={(files, source, current) => {
			pickingArt = false;
			drawArt(files, source, current);
		}}
	/>{/if}

{#snippet demoGate()}
	<div class="bu-notice" data-size="compact" data-tone="neutral">
		<Sparkles size={16} />
		<span>{t('newItem.demo')}</span>
	</div>
	<button
		class="bu-btn"
		data-variant="primary"
		type="button"
		data-trail="newItem.createCharacter"
		onclick={openNewCharacter}
		>{openerLabel(t('welcome.createYourCharacter'))}<SurfaceChevron /></button
	>
	<button
		class="bu-btn copy-demo"
		data-variant="outline"
		type="button"
		data-trail="newItem.copyDemo"
		onclick={useCopy}
		disabled={busy}
	>
		<span class:copy-hidden={busy}>{t('newItem.copyDemo')}</span>
		<span class:copy-hidden={!busy}>{t('common.copying')}</span>
	</button>
{/snippet}

{#snippet section(sectionId: string)}
	{#if sectionId === 'describe'}
		{#if replacing}<p class="small bu-muted">
				{t('newItem.replaces', { name: replacing.name })}
			</p>{/if}
		<div class="field">
			<label class="bu-sr" for="{formId}-prompt">{t('newItem.what')}</label>
			<PromptField
				id="{formId}-prompt"
				value={prompt}
				onvalue={(text) => (prompt = text)}
				spec={enhanceSpec}
				activity={{ scope: enhanceScope, label: 'Enhance item prompt' }}
				maxOutput={ITEM_PROMPT_MAX}
				enhanceDisabled={busy}
				rows={2}
				onkeydown={(event) => {
					if (!isSubmitShortcut(event)) return;
					event.preventDefault();
					if (blocker) blocker.field()?.focus();
					else press();
				}}
				keyshortcuts="Control+Enter Meta+Enter"
				describedby="{formId}-submit-hint"
				placeholder={t('newItem.placeholder', {
					idea: suggestions[0]?.title ?? t('newItem.defaultIdea')
				})}
				maxlength={ITEM_PROMPT_MAX}
			/>
			<PromptSuggestions
				label={t('newItem.ideas')}
				value={prompt}
				{suggestions}
				onpick={(idea) => (prompt = idea.prompt)}
			/>
		</div>
		<p class="bu-sr" id="{formId}-submit-hint">{t('newItem.shortcut')}</p>
		{#if !replacing}
			<CreationName
				label={t('itemDrafts.itemName')}
				bind:value={name}
				placeholder={suggestedName}
				disabled={busy}
			/>
		{/if}
		<ReferenceField
			bind:value={reference}
			bind:loading={referenceLoading}
			max={referenceMax}
			sideBySide
			inspectColors
			hint={t('newItem.referenceHint')}
			disabled={busy}
		>
			{#snippet source(onfiles, disabled)}<ItemReferencePicker
					max={referenceMax}
					{onfiles}
					{disabled}
				/>{/snippet}
		</ReferenceField>
		{#if offHandHint}<p class="bu-notice" data-size="compact" data-tone="neutral">
				<Info size={16} /><span>{t('newItem.offHandHint')}</span><button
					class="bu-action btn sm"
					data-variant="outline"
					data-trail="newItem.useOffHand"
					onclick={() => (group = 'off_hand')}>{t('newItem.useOffHand')}</button
				>
			</p>{/if}
		<!-- Always present and only filled while the hint shows: announced once, not on every keystroke. -->
		<span class="sr" aria-live="polite">{offHandHint ? t('newItem.offHandHint') : ''}</span>
		<p class="muted small">{t('newItem.standingFirst')}</p>
		<!-- What happens after paying stays in view, not behind Advanced. -->
		<p class="faint small">{t('newItem.checksNote')}</p>
	{:else if sectionId === 'slot'}
		<ItemSlotChoices
			id="{formId}-slots"
			manifest={m}
			categories={all}
			{shown}
			selected={group}
			disabled={busy}
			onselect={(key) => (group = key)}
		/>
		{#if !shown.some((c) => c.key === group)}<p class="faint small">
				{t('newItem.notShown')}
			</p>{/if}
		{#if clothesNote}<p class="faint small">{displayMessage(clothesNote)}</p>{/if}
		{#if side}<p class="faint small">
				{side === 'right' ? t('newItem.rightHand') : t('newItem.leftHand')}
			</p>
			{#if handNote}<p class="faint small">{handNote}</p>{/if}{/if}
	{:else if sectionId === 'color'}
		<div class="field">
			<!-- svelte-ignore a11y_interactive_supports_focus -->
			<div id="{formId}-colors" class="dots" role="radiogroup" aria-label={t('newItem.colorHint')}>
				<button
					class="dot-swatch none bu-action"
					type="button"
					role="radio"
					aria-checked={!color}
					tabindex={!color ? 0 : -1}
					data-trail="newItem.anyColor"
					onclick={() => (color = '')}>{t('newItem.anyColor')}</button
				>
				{#each Object.entries(SWATCHES) as [n, hex] (n)}
					<button
						class="dot-swatch"
						type="button"
						role="radio"
						aria-checked={color === n}
						tabindex={color === n ? 0 : -1}
						aria-label={displaySwatch(n)}
						title={displaySwatch(n)}
						style:background={hex}
						data-trail="newItem.color"
						onclick={() => (color = n)}
					></button>
				{/each}
			</div>
		</div>
	{:else}
		{#if savedModelUnavailable && automaticRoute.plan}
			<p class="faint small" role="status">
				{t('creationSettings.fallback', {
					setting: t('modelPicker.title'),
					value: t('modelPicker.itemStanding.automatic')
				})}
			</p>
		{/if}
		{#if canFit || requestedMethod === 'skel'}
			<div class="field">
				<label for="{formId}-method" class="label">{t('newItem.drawing')}</label>
				<select
					id="{formId}-method"
					class="bu-select input"
					value={requestedMethod ?? automatic ?? 'anchor'}
					disabled={busy}
					aria-describedby={joints?.quote?.generations ? `${formId}-joint-cost` : undefined}
					onchange={(event) => (methodChoice = event.currentTarget.value as Method)}
				>
					<option value="anchor">{t('newItem.direct')}</option>
					<option value="skel" disabled={!canFit}>{t('newItem.skeleton')}</option>
				</select>
			</div>
		{/if}
		<div class="field">
			<label for="{formId}-model" class="label">{t('modelPicker.title')}</label>
			<ModelPicker
				picker="itemStanding"
				id="{formId}-model"
				placement="top-start"
				value={model}
				prices={modelPrices}
				planned={automaticModel ? { automatic: { model: automaticModel } } : undefined}
				unavailable={flash.plan ? undefined : { 'pro-flash': flash.error }}
				disabled={busy}
				onpick={(next) => (modelChoice = next)}
			/>
			{#if model === 'pro-flash' && !flash.plan}
				<p class="faint small">{t('modelPicker.itemStanding.choose')}</p>
			{/if}
		</div>
		{#if plan}<p class="faint small">
				{plan.cell
					? t('newItem.planCanvas', {
							calls: formatNumber(plan.calls, { useGrouping: false }),
							cells: formatNumber(plan.cells, { useGrouping: false }),
							route: t(plan.method === 'skel' ? 'newItem.skeleton' : 'newItem.direct'),
							cell: formatNumber(plan.cell, { useGrouping: false })
						})
					: t('newItem.plan', {
							calls: formatNumber(plan.calls, { useGrouping: false }),
							cells: formatNumber(plan.cells, { useGrouping: false }),
							route: t(plan.method === 'skel' ? 'newItem.skeleton' : 'newItem.direct')
						})}
				{t('newItem.footNote', { minutes: formatNumber(plan.minutes) })}
			</p>{/if}
		<ApiPeek
			targets={[
				{
					scope: 'item-make',
					label: t('newItem.makeLabel'),
					plan: itemPlan(context, { ...plannedInput, model }, joints?.quote)
				}
			]}
		/>
	{/if}
{/snippet}

{#snippet receipt()}
	<PaidAction
		recap={[
			{ text: slotName(slot), onclick: () => void panel?.jump('slot', checkedSlot()) },
			{
				text: color ? displaySwatch(color) : t('creation.anyColor'),
				onclick: () => void panel?.jump('color', checkedColor())
			}
		]}
		{note}
		{alerts}
		blocker={blocker?.text}
		label={t('newItem.makeLabel')}
		scope={[
			...(compact && blocker ? [slotName(slot)] : []),
			t('costSheet.standingOnly'),
			...(model === 'automatic' ? [] : [choiceLabel('itemStanding', model)])
		]}
		estimate={gens === undefined ? undefined : t('moves.estimate', { gens: formatNumber(gens) })}
		busy={busy || referenceLoading || gens === undefined || !plan?.calls || tierBlocked}
		{compact}
		onpress={press}
		onblocked={() => {
			const field = blocker?.field();
			const sectionId = field
				?.closest<HTMLElement>('.creation-section')
				?.id.replace('creation-', '');
			if (sectionId) void panel?.jump(sectionId, field);
			else if (blocker && !field) void panel?.jump('advanced');
		}}
	/>
{/snippet}

{#snippet note()}
	{#if gens === undefined}<span>{t('stateGeneration.quoting')}</span>{/if}
	{#if joints?.quote?.generations}<span id="{formId}-joint-cost"
			>{t('newItem.jointChecks', { gens: formatNumber(joints.quote.generations) })}</span
		>{/if}
{/snippet}

{#snippet alerts()}
	<TierNotice id="{formId}-tier" {minimumTier} feature={t('newItem.feature')} />
	<PoseIssues issues={plan?.poseIssues ?? []} />
{/snippet}

<style>
	.field p {
		margin: 0;
	}
	.copy-demo {
		display: inline-grid;
	}
	.copy-demo > span {
		grid-area: 1 / 1;
	}
	.copy-hidden {
		visibility: hidden;
	}
</style>
