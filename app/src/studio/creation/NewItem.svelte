<script lang="ts">
	// New item, a creation screen: Describe, Slot, Color and Advanced (fit method, model, name, Import items). The stage
	// stands on the standing pose (items are drawn standing first) through the presentation override, with corner brackets
	// on the chosen slot. The input stays in formDrafts.item when the screen is left (Back, Escape, browser Back, Connect) and
	// comes back when it opens again from the same place for the same character. Making it returns to the Wardrobe, where
	// the item shows its generating tile.
	import { untrack } from 'svelte';
	import { formatNumber, getLocale, t } from 'whisper-i18n/svelte';
	import { intl } from 'whisper-i18n';
	import CreationPanel from './CreationPanel.svelte';
	import PaidAction from './PaidAction.svelte';
	import type { CreationSection } from './creationPanel.ts';
	import GroupIcon from '../GroupIcon.svelte';
	import PromptField from '../PromptField.svelte';
	import PromptSuggestions from '../PromptSuggestions.svelte';
	import ReferenceField from '../ReferenceField.svelte';
	import TierNotice from '../TierNotice.svelte';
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
	import { formDrafts } from '../formDrafts.ts';
	import { itemNameFrom, mirroredHandsNote, namesOffHandItem } from '../model.ts';
	import {
		baseClothesNote,
		categories,
		profileOf,
		shownCategories,
		slotDef,
		slotLabelMessage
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
		openImport,
		openProject,
		openNewItem,
		openNewCharacter,
		toast
	} from '../state.svelte.ts';
	import { encodePng } from '../../lib/image/png.ts';
	import { readReference } from '../../lib/image/reference.ts';
	import { SWATCHES } from '../../lib/dress/dress.ts';
	import { reviewItemStanding, type RigCtx } from '../../lib/items/run.ts';
	import { padOf, type Method } from '../../lib/items/items.ts';
	import { DEFAULT_MOVE } from '../../lib/rig/rig.ts';
	import { Import, Info, Sparkles, TriangleAlert } from '../icons.ts';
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
	const requested = saved?.group ?? opened.group;
	let group = $state(
		untrack(() => (all.some((c) => c.key === requested) ? requested : (shown[0]?.key ?? 'head')))
	);
	// One category is one slot.
	const slot = $derived(group);
	let prompt = $state(saved?.prompt ?? opened.prompt);
	let color = $state(saved?.color ?? '');
	let name = $state(saved?.name ?? opened.name);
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
				const png = await encodePng(referenceFrom);
				const file = new File([png], `${untrack(() => name) || 'reference'}.png`, {
					type: 'image/png'
				});
				reference = await readReference(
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

	// Kept for this session: Back, Connect and every other way out leave the input as it is.
	let draft: typeof formDrafts.item;
	$effect(() => {
		formDrafts.item = draft = {
			projectId,
			sourceGroup: opened.group,
			sourcePrompt: opened.prompt,
			...(opened.supersedes ? { sourceItem: opened.supersedes.id } : {}),
			...(opened.referenceItemId ? { referenceItemId: opened.referenceItemId } : {}),
			group,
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
	});

	// The stage stands on the standing pose, where the item is drawn first, and brackets mark the slot on it.
	const standing = untrack(() =>
		m?.rig.animations.some(({ id }) => id === DEFAULT_MOVE)
			? DEFAULT_MOVE
			: m?.rig.animations[0]?.id
	);
	if (standing) experience.frozen = { clip: standing, frame: 0, direction: untrack(() => ui.dir) };
	const slotName = (key: string) => displayMessage(slotLabelMessage(m, key));
	$effect(() => {
		experience.slotMark = isDemo() ? null : { slot, label: slotName(slot) };
	});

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
	const visibleSlots = $derived(all.filter((c) => shown.some((s) => s.key === c.key)));
	const hiddenSlots = $derived(all.filter((c) => !shown.some((s) => s.key === c.key)));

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
				void make(i, consent);
			},
			plan.minimumTier,
			generationPurchase(i.name, gens)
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
		{ id: 'describe', label: t('creation.describe') },
		{
			id: 'slot',
			label: t('creation.slot'),
			value: slotName(slot),
			changed: group !== opened.group
		},
		{
			id: 'color',
			label: t('creation.color'),
			value: color ? displaySwatch(color) : t('newItem.anyColor'),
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
			changed: !!methodChoice || !!modelChoice || !!name.trim(),
			disclosure: { open: advanced, ontoggle: (open) => (advanced = open) }
		}
	]);
	let panel = $state<CreationPanel>();
	const checkedSlot = () =>
		document.querySelector<HTMLElement>(`#${CSS.escape(formId)}-slots [aria-checked=true]`);
	const checkedColor = () =>
		document.querySelector<HTMLElement>(`#${CSS.escape(formId)}-colors [aria-checked=true]`);
</script>

{#if isDemo()}
	<CreationPanel sections={[]} {section} gate={demoGate} />
{:else}
	<CreationPanel bind:this={panel} {sections} {section} footer={receipt} {compact} />
{/if}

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
		<p class="muted small">{t('newItem.standingFirst')}</p>
		<div class="field">
			<label class="label" for="{formId}-prompt">{t('newItem.what')}</label>
			<PromptField
				id="{formId}-prompt"
				value={prompt}
				onvalue={(text) => (prompt = text)}
				spec={enhanceSpec}
				activity={{ scope: enhanceScope, label: 'Enhance item prompt' }}
				maxOutput={ITEM_PROMPT_MAX}
				enhanceDisabled={busy}
				rows={3}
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
		<p class="faint small" id="{formId}-submit-hint">{t('newItem.shortcut')}</p>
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
		<!-- Always present and only filled while the hint shows: announced once, not on every keystroke. -->
		<span class="sr" aria-live="polite">{offHandHint ? t('newItem.offHandHint') : ''}</span>
		<!-- What happens after paying stays in view, not behind Advanced. -->
		<p class="faint small">{t('newItem.checksNote')}</p>
	{:else if sectionId === 'slot'}
		<div
			id="{formId}-slots"
			class="slot-tiles"
			role="radiogroup"
			aria-label={t('newItem.where')}
			tabindex="-1"
		>
			{#each visibleSlots as category (category.key)}{@render slotTile(category.key)}{/each}
			{#if hiddenSlots.length}
				<p class="slot-group faint small" aria-hidden="true">{t('wardrobe.notShown')}</p>
				{#each hiddenSlots as category (category.key)}{@render slotTile(category.key)}{/each}
			{/if}
		</div>
		{#if hiddenSlots.some((c) => c.key === group)}<p class="faint small">
				{t('newItem.notShown')}
			</p>{/if}
		{#if clothesNote}<p class="faint small">{displayMessage(clothesNote)}</p>{/if}
		{#if side}<p class="faint small">
				{side === 'right' ? t('newItem.rightHand') : t('newItem.leftHand')}
			</p>
			{#if handNote}<p class="faint small">{handNote}</p>{/if}{/if}
	{:else if sectionId === 'color'}
		<div class="field">
			<span class="label" id="{formId}-color-label"
				>{t('newItem.colorHint')} <span class="faint">{t('common.optional')}</span></span
			>
			<!-- svelte-ignore a11y_interactive_supports_focus -->
			<div id="{formId}-colors" class="dots" role="radiogroup" aria-label={t('newItem.colorHint')}>
				<button
					class="dot-swatch none"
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
		<ApiPeek
			targets={[
				{
					scope: 'item-make',
					label: t('newItem.makeLabel'),
					plan: itemPlan(context, { ...plannedInput, model }, joints?.quote)
				}
			]}
		/>
		<!-- Bringing items in from a ZIP or another character is a different task from making one: a quiet way there. -->
		<button
			class="bu-action import-link"
			data-variant="quiet"
			type="button"
			aria-haspopup="dialog"
			data-trail="newItem.import"
			disabled={busy}
			onclick={() => openImport('items', undefined, group)}
			><Import size={16} />{t('itemImport.title')}</button
		>
	{/if}
{/snippet}

{#snippet slotTile(key: string)}
	{@const checked = key === group}
	<button
		class="bu-tile slot-tile"
		type="button"
		role="radio"
		aria-checked={checked}
		tabindex={checked ? 0 : -1}
		aria-disabled={busy}
		data-trail="newItem.slot"
		onclick={() => {
			if (!busy) group = key;
		}}
		><span class="bu-tile-art"><GroupIcon group={key} surface="thumbnail" /></span><span
			class="bu-tile-label">{slotName(key)}</span
		></button
	>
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
		scope={model === 'automatic' ? [] : [choiceLabel('itemStanding', model)]}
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
	{#if plan && gens !== undefined}<span
			>{t('newItem.footNote', { minutes: formatNumber(plan.minutes) })}</span
		>{:else}<span>{t('stateGeneration.quoting')}</span>{/if}
	{#if joints?.quote?.generations}<span id="{formId}-joint-cost"
			>{t('newItem.jointChecks', { gens: formatNumber(joints.quote.generations) })}</span
		>{/if}
{/snippet}

{#snippet alerts()}
	<TierNotice id="{formId}-tier" {minimumTier} feature={t('newItem.feature')} />
	<PoseIssues issues={plan?.poseIssues ?? []} />
	{#if blocker && (planned.error || joints?.error || jointsStopped)}<p
			class="bu-notice"
			data-size="compact"
			data-tone="warning"
			role="alert"
		>
			<TriangleAlert size={16} /><span>{blocker.text}</span>
		</p>{/if}
{/snippet}

<style>
	.field p {
		margin: 0;
	}
	/* Tiles at least 80 px wide, as many as fit; the Not shown label takes a whole row. */
	.slot-tiles {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(88px, 1fr));
		gap: 8px;
		padding: 4px;
		margin: -4px;
	}
	.slot-tile {
		min-height: 80px;
	}
	.slot-group {
		grid-column: 1 / -1;
		margin: 4px 0 0;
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
	.import-link {
		justify-self: start;
		gap: 6px;
		min-height: 44px;
		padding-inline: 4px;
	}
</style>
