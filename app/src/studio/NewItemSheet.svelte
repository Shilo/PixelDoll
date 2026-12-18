<script lang="ts">
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { openerLabel } from './openerLabel.ts';
	import Sheet from './Sheet.svelte';
	import PromptField from './PromptField.svelte';
	import PromptSuggestions from './PromptSuggestions.svelte';
	import { promptSuggestions } from './promptSuggestions.svelte.ts';
	import SlotPicker from './SlotPicker.svelte';
	import type { EnhanceSpec } from './promptEnhance.ts';
	import ReferenceField from './ReferenceField.svelte';
	import TierNotice from './TierNotice.svelte';
	import PoseIssues from './PoseIssues.svelte';
	import { app, getKeyRevision } from '../lib/app.svelte.ts';
	import { tierDecision } from '../lib/pixellab/plans.ts';
	import { default as ApiPeek } from './ApiPeek.svelte';
	import { itemPlan } from './apiPlans.ts';
	import { formDrafts } from './formDrafts.ts';
	import { itemNameFrom, mirroredHandsNote, namesOffHandItem } from './model.ts';
	import {
		baseClothesNote,
		categories,
		profileOf,
		shownCategories,
		slotDef,
		slotLabel
	} from './slots.ts';
	import type { Manifest } from '../lib/store/manifest.ts';
	import { untrack } from 'svelte';
	import { handSide } from '../lib/compose/compose.ts';
	import { referenceKey } from '../lib/image/chroma.ts';
	import { stableStringify } from '../lib/image/hash.ts';
	import { itemMethod, itemRoute, newItemSpec, type NewItemInput } from './itemRoute.ts';
	import { openingCreationSettings } from './creationSettings.ts';
	import ModelPicker from './ModelPicker.svelte';
	import { MODEL_NAMES, standingModelPrice } from './modelPickers.ts';
	import {
		finishItemVariation,
		itemVariationBatches,
		itemVariationFinishQuote
	} from './itemVariations.svelte.ts';
	import { quoteItemJoints, type ItemJointQuote } from './itemJointFit.ts';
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
		takeImport,
		toast
	} from './state.svelte.ts';
	import { encodePng } from '../lib/image/png.ts';
	import { readReference } from '../lib/image/reference.ts';
	import { SWATCHES } from '../lib/dress/dress.ts';
	import { reviewItemStanding, type RigCtx } from '../lib/items/run.ts';
	import { padOf, type Method } from '../lib/items/items.ts';
	import { ChevronRight, Info, Sparkles, TriangleAlert } from './icons.ts';
	import ImportItemsPane from './ImportItemsPane.svelte';
	import ImportFoot from './ImportFoot.svelte';
	import { ItemImporter } from './itemImporter.svelte.ts';
	import DrawImportMenu from './DrawImportMenu.svelte';
	import PixelLabArtSheet, {
		resumeArtPicker,
		takeArtPickerResume
	} from './PixelLabArtSheet.svelte';
	import {
		artName,
		canDraw,
		cancelLaunch,
		drawItem,
		drawOrImportOpener
	} from './drawing.svelte.ts';
	import { leaveSheetForm, showSheetPage } from './sheetPage.ts';
	import type { SharedItem } from '../lib/equipment/shared.ts';
	import { freeItemName } from '../lib/equipment/copy.ts';
	import { displayDirectionInSentence } from './displayDirection.ts';
	import { displaySwatch } from './displaySwatch.ts';
	import { displayError, displayMessage, errorMessage } from '../lib/i18n.ts';
	import { formatNumber, getLocale, t } from 'whisper-i18n/svelte';
	import { intl } from 'whisper-i18n';

	const variation = untrack(() => ui.newItem.variation);
	const openedProject = untrack(() => doc.id);
	let finishOffer = $state(variation?.offer);
	let finishNotice = $state('');
	const candidate = $derived(
		variation &&
			itemVariationBatches()
				.find((batch) => batch.id === variation.batchId)
				?.candidates.find((draft) => draft.id === variation.candidateId)
	);
	const draft =
		!variation &&
		formDrafts.item?.projectId === doc.id &&
		formDrafts.item.sourceGroup === ui.newItem.group &&
		formDrafts.item.sourcePrompt === ui.newItem.prompt &&
		formDrafts.item.sourceItem === ui.newItem.supersedes?.id
			? formDrafts.item
			: undefined;
	if (draft) formDrafts.item = undefined;
	const m = $derived(store.project?.manifest);
	// Every category of this character is offered; Not shown ones come last and are shown once an item starts there.
	const all = $derived(m ? categories(m) : []);
	const shown = $derived(m ? shownCategories(m, busySlots(m)) : []);
	const requested = draft?.group ?? ui.newItem.group;
	let group = $state(
		untrack(() => (all.some((c) => c.key === requested) ? requested : (shown[0]?.key ?? 'head')))
	);
	// One category is one slot.
	const slot = $derived(group);
	let prompt = $state(draft?.prompt ?? ui.newItem.prompt);
	let color = $state(draft?.color ?? '');
	let name = $state(draft?.name ?? ui.newItem.name);
	let methodChoice = $state<Method | undefined>(draft?.method);
	const savedModel = openingCreationSettings('items').model;
	let modelChoice = $state(draft?.model);
	let advanced = $state(!!draft?.method || (draft?.model ?? savedModel) !== 'automatic');
	let busy = $state(false);
	let reference = $state(draft?.reference);
	/** The reference the sheet opened with (a draft's, or Make copy for self's), which closing does not lose. */
	let openedReference = $state(draft?.reference);
	// Typed text or a picked reference that closing would lose.
	const typedAtStart = untrack(
		() => `${prompt}
${name}`
	);
	const dirty = $derived(
		`${prompt}
${name}` !== typedAtStart || reference !== openedReference
	);
	let referenceLoading = $state(false);
	// Make copy for self opens with the item's first frame attached, read like a picked file so it is sized for this
	// item's canvas.
	const referenceFrom = untrack(() => (draft ? undefined : ui.newItem.referenceFrom));
	/** Redraw: the item this one replaces once kept, while it stays in the same category. */
	const supersedes = untrack(() => ui.newItem.supersedes);
	const supersedeSlot = untrack(() => ui.newItem.slot);
	const redrawRoute = untrack(() => ui.newItem.redrawRoute);
	if (referenceFrom) {
		referenceLoading = true;
		void (async () => {
			try {
				const png = await encodePng(referenceFrom);
				const file = new File([png], `${untrack(() => name) || 'reference'}.png`, {
					type: 'image/png'
				});
				reference = openedReference = await readReference(
					file,
					untrack(() => referenceMax),
					true
				);
			} catch (error) {
				toast(errorMessage(error), { tone: 'danger', error });
			} finally {
				referenceLoading = false;
			}
		})();
	}
	const profile = $derived(profileOf(m, group));
	const suggestions = $derived(
		promptSuggestions(`item.${profile === 'body' ? 'accessory' : profile}`)
	);
	const fullPrompt = $derived(`${prompt.trim()}${color ? `, ${color} colored` : ''}`);
	const suggestedName = $derived(name.trim() || itemNameFrom(prompt));
	const itemName = $derived(suggestedName || 'New item');
	const replacing = $derived(supersedes && slot === supersedeSlot ? supersedes : undefined);
	const input = $derived({
		name: itemName,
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
	const rec = $derived(store.exportRecord?.id === doc.id ? store.exportRecord : undefined);
	const context = $derived<RigCtx | null>(
		store.project && rec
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
		if (variation) return { plan: null, error: '' };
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
	const minimumTier = $derived(finishOffer?.tier ?? plan?.minimumTier ?? 0);
	const tierBlocked = $derived(
		tierDecision(app.balance, { required: minimumTier }).kind === 'required'
	);
	const canFinish = $derived(
		!!finishOffer &&
			!tierBlocked &&
			!busy &&
			(candidate?.phase === 'preview' ||
				(candidate?.phase === 'complete' && finishOffer.gens === 0))
	);
	const canMake = $derived(
		!!prompt.trim() &&
			!busy &&
			!referenceLoading &&
			!!plan?.calls &&
			gens !== undefined &&
			!tierBlocked &&
			!jointsStopped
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
	const enhanceScope = `item-enhance:${doc.id}:${crypto.randomUUID()}`;
	// The hand a held category uses, from its own definition (a built-in that holds nothing yet uses its catalog default).
	const side = $derived.by(() => {
		const def = slotDef(m, group);
		return def ? handSide({ slots: [def] } as Manifest, group) : undefined;
	});
	const offHandHint = $derived(group === 'main_hand' && namesOffHandItem(prompt));
	const clothesNote = $derived(
		m && profile === 'underwear'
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

	// Import: a page of this sheet (a ZIP dropped on the Wardrobe opens on it); Back keeps the form as it was.
	const opening = variation ? undefined : takeImport('items');
	let importing = $state(!!opening);
	// Pictures of the item open in the drawing surface, to line up on the character before it is added.
	const importer = new ItemImporter((files) => draw(files));
	/** `current`: art from PixelLab still belongs to the connection it was read with. */
	function draw(files: readonly File[] = [], source?: string, current?: () => boolean) {
		void drawItem(
			slot,
			name.trim() || artName(files, source) || itemNameFrom(prompt) || slotLabel(m, group),
			files,
			current
		);
	}
	if (opening?.files) void importer.read(opening.files);
	// From PixelLab: its picker over this sheet. Connecting first replaces the sheet, which then opens again on it.
	let pickingArt = $state(takeArtPickerResume() && !variation && !isDemo());
	function fromPixelLab() {
		if (!app.key || app.keyRejected) keepDraft(methodChoice);
		withKey(() => {
			if (ui.sheet === 'newitem') pickingArt = true;
			else {
				resumeArtPicker();
				ui.sheet = 'newitem';
			}
		});
	}
	$effect(() => () => {
		importer.gone = true;
	});
	function page(inner: boolean) {
		cancelLaunch();
		if (inner) leaveSheetForm();
		importing = inner;
		void showSheetPage(inner);
	}
	/** An item of another body, made new here: the form, filled in from it (a name in use as "Name 2"), ready to read. */
	async function makeFrom(entry: SharedItem) {
		if (all.some((c) => c.key === entry.item.slot)) group = entry.item.slot;
		prompt = entry.item.prompt;
		name = freeItemName(
			entry.item.name,
			(m?.items ?? []).filter((it) => it.slot !== 'body' && !it.variantOf)
		);
		color = '';
		reference = undefined;
		importing = false;
		await showSheetPage(false);
		document.querySelector<HTMLElement>('dialog.sheet[open] .sheet-body textarea')?.focus();
	}

	async function make(i: NewItemInput, consent: NonNullable<Parameters<typeof startItem>[1]>) {
		busy = true;
		const wearNew = ui.newItem.wear;
		try {
			ui.sheet = null;
			const id = await startItem(i, {
				...consent,
				keyRevision: consent.keyRevision ?? getKeyRevision()
			});
			if (id) {
				formDrafts.item = undefined;
				// Started from Wardrobe's Equipped: the new item goes on as it generates, unless its slot already wears a
				// draft (this one, worn meanwhile, or another chosen since).
				const slot = itemGenerations.find((g) => g.draft.spec.id === id)?.draft.spec.slot;
				if (wearNew && slot && !doc.drafts[slot]) wearDraft(id);
				ui.tab = 'wardrobe';
				ui.tryOnCharacter = '';
			} else if (doc.id === consent.projectId && !ui.sheet) ui.sheet = 'newitem';
		} catch (error) {
			toast(errorMessage(error), { tone: 'danger', error });
			if (doc.id === consent.projectId && !ui.sheet) ui.sheet = 'newitem';
		} finally {
			busy = false;
		}
	}
	async function useCopy() {
		busy = true;
		try {
			await copyDemo();
		} finally {
			busy = false;
		}
	}
	async function finishDraft() {
		if (!variation || !canFinish || !finishOffer) return;
		const { batchId, candidateId } = variation;
		const keyRevision = getKeyRevision();
		const stillReviewing = () =>
			ui.sheet === 'newitem' &&
			doc.id === openedProject &&
			ui.newItem.variation?.batchId === batchId &&
			ui.newItem.variation.candidateId === candidateId;
		busy = true;
		finishNotice = '';
		try {
			const fresh = await itemVariationFinishQuote(batchId, candidateId);
			if (!stillReviewing()) return;
			if (getKeyRevision() !== keyRevision) {
				finishNotice = t('connectSheet.connectionChanged');
				return;
			}
			if (!fresh || stableStringify(fresh) !== stableStringify(finishOffer)) {
				finishOffer = fresh ?? undefined;
				finishNotice = t(
					fresh ? 'state.theAttemptPriceChangedReviewTheCurrent' : 'itemDrafts.finishUnavailable'
				);
				return;
			}
			await finishItemVariation(batchId, candidateId, fresh, () => {
				if (stillReviewing()) ui.sheet = null;
			});
		} catch (error) {
			if (stillReviewing()) finishNotice = displayError(error);
		} finally {
			busy = false;
		}
	}
	/** The form as it is, for the sheet to open with again after Connect replaces it. */
	function keepDraft(method: Method | undefined) {
		formDrafts.item = {
			projectId: doc.id,
			sourceGroup: ui.newItem.group,
			sourcePrompt: ui.newItem.prompt,
			...(ui.newItem.supersedes ? { sourceItem: ui.newItem.supersedes.id } : {}),
			group,
			slot,
			prompt,
			color,
			name,
			method,
			model: modelChoice,
			...(reference ? { reference } : {})
		};
	}
	function go() {
		if (variation) {
			void finishDraft();
			return;
		}
		if (!canMake || !plan || !m || !context || gens === undefined) return;
		const i = { ...$state.snapshot(plannedInput), method: plan.method, model };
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
		busy = true;
		keepDraft(plan.method);
		const consent = {
			projectId: doc.id,
			gens,
			standingInputs,
			rig: JSON.stringify(m.rig),
			...(app.key && !app.keyRejected ? { keyRevision: getKeyRevision() } : {}),
			...(joints?.quote ? { joints: joints.quote } : {})
		};
		withKey(() => void make(i, consent), plan.minimumTier, generationPurchase(i.name, gens));
	}
	function promptKeydown(event: KeyboardEvent) {
		if (
			event.key !== 'Enter' ||
			!(event.ctrlKey || event.metaKey) ||
			event.altKey ||
			event.shiftKey ||
			event.isComposing ||
			event.repeat ||
			event.defaultPrevented
		)
			return;
		event.preventDefault();
		go();
	}
</script>

{#snippet foot()}
	<span class="foot-note"
		>{plan ? t('newItem.footNote', { minutes: formatNumber(plan.minutes) }) : ''}</span
	>
	<span class="api-action"
		><button
			class="bu-action btn primary lg"
			data-variant="primary"
			disabled={variation ? !canFinish : !canMake}
			aria-describedby={[
				tierBlocked && 'new-item-tier',
				variation && finishOffer?.sentBeforeBackup && 'finish-sent-before-backup'
			]
				.filter(Boolean)
				.join(' ') || undefined}
			data-trail="newItem.make"
			onclick={go}
			>{#if variation}
				{#if finishOffer?.gens === 0}{t('itemDrafts.keep')}{:else}
					{t('itemDrafts.finishShort', {
						estimate: t('moves.estimate', {
							gens: finishOffer ? formatNumber(finishOffer.gens) : '–'
						})
					})}
				{/if}
			{:else}
				{t('newItem.make')}
				<span class="cost"
					>{t('moves.estimate', { gens: gens === undefined ? '–' : formatNumber(gens) })}</span
				>
			{/if}</button
		></span
	>
{/snippet}
{#snippet importFoot()}
	<ImportFoot
		busy={importer.busy}
		disabled={!importer.chosen.length}
		onimport={() => void importer.save()}
	/>
{/snippet}

{#snippet drawOrImport(id: string)}<DrawImportMenu
		{id}
		ondraw={() => draw()}
		onimport={() => page(true)}
		onpixellab={fromPixelLab}
	/>{/snippet}

<Sheet
	title={variation
		? t('itemDrafts.finish', { name: variation.offer.name })
		: importing
			? t('itemImport.title')
			: t('newItem.title')}
	className={importing ? 'importing' : ''}
	{dirty}
	onclose={() => (ui.sheet = null)}
	back={importing ? () => page(false) : undefined}
	backTo={t('newItem.title')}
	opener={isDemo() || importing || variation
		? undefined
		: drawOrImportOpener(() => page(true), drawOrImport)}
	locked={importing && importer.busy && !!importer.review}
	footer={isDemo() ? undefined : importing ? (importer.ready ? importFoot : undefined) : foot}
>
	{#snippet developer()}
		{#if !importing && !variation}<ApiPeek
				targets={[
					{
						scope: 'item-make',
						label: t('newItem.makeLabel'),
						plan: itemPlan(context, { ...plannedInput, model }, joints?.quote)
					}
				]}
			/>{/if}
	{/snippet}

	{#if importing}<ImportItemsPane
			{importer}
			art={canDraw() ? t('drawing.itemArt') : undefined}
			onmake={makeFrom}
		/>{/if}
	{#if !isDemo()}<TierNotice id="new-item-tier" {minimumTier} feature={t('newItem.feature')} />{/if}
	{#if isDemo()}
		<div class="bu-notice" data-size="compact" data-tone="neutral">
			<Sparkles size={16} />
			<span>{t('newItem.demo')}</span>
		</div>
		<div class="actions">
			<button
				class="bu-action btn primary"
				data-variant="primary"
				data-trail="newItem.createCharacter"
				onclick={() => (ui.sheet = 'create')}
				>{openerLabel(t('welcome.createYourCharacter'))}<SurfaceChevron /></button
			>
			<button
				class="bu-action btn copy-demo"
				data-variant="outline"
				data-trail="newItem.copyDemo"
				onclick={useCopy}
				disabled={busy}
			>
				<span class:copy-hidden={busy}>{t('newItem.copyDemo')}</span>
				<span class:copy-hidden={!busy}>{t('common.copying')}</span>
			</button>
		</div>
	{:else if variation}
		<div class="form">
			<p class="muted small">{t('itemDrafts.preserve')}</p>
			<div class="field">
				<SlotPicker
					manifest={m}
					categories={all}
					{shown}
					value={group}
					label={t('newItem.where')}
					disabled
					onselect={(key) => (group = key)}
				/>
			</div>
			<details class="disclosure">
				<summary><ChevronRight size={14} />{t('common.advanced')}</summary>
				<div class="field">
					<span class="label">{t('newItem.drawing')}</span>
					<span>{t('newItem.direct')}</span>
				</div>
			</details>
			{#if finishNotice}
				<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
					{finishNotice}
				</p>
			{/if}
			{#if finishOffer?.sentBeforeBackup}<p
					class="bu-notice"
					data-size="compact"
					data-tone="warning"
					id="finish-sent-before-backup"
				>
					<TriangleAlert size={16} /><span>{t('itemDrafts.finishSentBeforeBackup')}</span>
				</p>{/if}
			{#if candidate?.warning}<p class="bu-notice" data-size="compact" data-tone="warning">
					<TriangleAlert size={16} /><span>{t('studioModel.health.look')}</span>
				</p>{/if}
		</div>
	{:else}
		<PoseIssues issues={plan?.poseIssues ?? []} />
		{#if replacing}<p class="small bu-muted">
				{t('newItem.replaces', { name: replacing.name })}
			</p>{/if}
		{#if savedModelUnavailable && automaticRoute.plan}
			<p class="faint small" role="status">
				{t('creationSettings.fallback', {
					setting: t('modelPicker.title'),
					value: t('modelPicker.itemStanding.automatic')
				})}
			</p>
		{/if}
		{#if joints?.quote?.generations}
			<p id="new-item-joint-cost" class="faint small">
				{t('newItem.jointChecks', { gens: formatNumber(joints.quote.generations) })}
			</p>
		{/if}
		{#if planned.error || joints?.error || jointsStopped}<p
				class="bu-notice"
				data-size="compact"
				data-tone="warning"
				role="alert"
			>
				<TriangleAlert size={16} /><span
					>{planned.error ||
						(joints?.error ? displayError(joints.error) : t('newItem.jointsUnavailable'))}</span
				>
			</p>{/if}
		<div class="form">
			<p class="muted small">
				{t('newItem.standingFirst')}
			</p>
			<div class="field">
				<SlotPicker
					manifest={m}
					categories={all}
					{shown}
					value={group}
					label={t('newItem.where')}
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
					{#if handNote}<p class="faint small">
							{handNote}
						</p>{/if}{/if}
				<!-- Always present and only filled while the hint shows: announced once, not on every keystroke. -->
				<span class="sr" aria-live="polite">{offHandHint ? t('newItem.offHandHint') : ''}</span>
			</div>
			<div class="field">
				<label class="label" for="item-prompt">{t('newItem.what')}</label>
				<PromptField
					id="item-prompt"
					value={prompt}
					onvalue={(text) => (prompt = text)}
					spec={enhanceSpec}
					activity={{ scope: enhanceScope, label: 'Enhance item prompt' }}
					maxOutput={ITEM_PROMPT_MAX}
					enhanceDisabled={busy}
					rows={2}
					onkeydown={promptKeydown}
					keyshortcuts="Control+Enter Meta+Enter"
					describedby="item-submit-hint"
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
			<p class="faint small" id="item-submit-hint">{t('newItem.shortcut')}</p>
			<ReferenceField
				bind:value={reference}
				bind:loading={referenceLoading}
				max={referenceMax}
				sideBySide
				inspectColors
				hint={t('newItem.referenceHint')}
				disabled={busy}
			/>
			{#if offHandHint}<p class="bu-notice" data-size="compact" data-tone="neutral">
					<Info size={16} /><span>{t('newItem.offHandHint')}</span><button
						class="bu-action btn sm"
						data-variant="outline"
						data-trail="newItem.useOffHand"
						onclick={() => (group = 'off_hand')}>{t('newItem.useOffHand')}</button
					>
				</p>{/if}
			<div class="field">
				<span class="label"
					>{t('newItem.colorHint')} <span class="faint">{t('common.optional')}</span></span
				>
				<div class="dots" role="radiogroup" aria-label={t('newItem.colorHint')}>
					<button
						class="dot-swatch none"
						role="radio"
						aria-checked={!color}
						tabindex={!color ? 0 : -1}
						data-trail="newItem.anyColor"
						onclick={() => (color = '')}>{t('newItem.anyColor')}</button
					>
					{#each Object.entries(SWATCHES) as [n, hex] (n)}
						<button
							class="dot-swatch"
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
			<p class="faint small">
				{t('newItem.checksNote')}
			</p>
			<details class="disclosure" bind:open={advanced}>
				<summary><ChevronRight size={14} />{t('common.advanced')}</summary>
				<div>
					{#if canFit || requestedMethod === 'skel'}
						<div class="field">
							<label for="new-item-method" class="label">{t('newItem.drawing')}</label>
							<select
								id="new-item-method"
								class="bu-select input"
								value={requestedMethod ?? automatic ?? 'anchor'}
								disabled={busy}
								aria-describedby={joints?.quote?.generations ? 'new-item-joint-cost' : undefined}
								onchange={(event) => (methodChoice = event.currentTarget.value as Method)}
							>
								<option value="anchor">{t('newItem.direct')}</option>
								<option value="skel" disabled={!canFit}>{t('newItem.skeleton')}</option>
							</select>
						</div>
					{/if}
					<label for="new-item-model" class="label">{t('modelPicker.title')}</label>
					<ModelPicker
						picker="itemStanding"
						id="new-item-model"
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
					<label class="field"
						><span class="label small">{t('common.name')}</span><input
							class="bu-input input"
							bind:value={name}
							placeholder={suggestedName || t('newItem.title')}
						/></label
					>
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
						</p>{/if}
				</div>
			</details>
		</div>
	{/if}
</Sheet>
{#if pickingArt}<PixelLabArtSheet
		overlay
		onclose={() => (pickingArt = false)}
		onpick={(files, source, current) => {
			pickingArt = false;
			draw(files, source, current);
		}}
	/>{/if}

<style>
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
