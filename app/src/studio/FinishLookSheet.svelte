<script lang="ts">
	// Finish a previewed look (New looks): its category and drawing are kept from the preview; the action draws the remaining
	// standing views for the price quoted when it opened, checked again before it spends.
	import Sheet from './Sheet.svelte';
	import SlotPicker from './SlotPicker.svelte';
	import TierNotice from './TierNotice.svelte';
	import { app, getKeyRevision } from '../lib/app.svelte.ts';
	import { tierDecision } from '../lib/pixellab/plans.ts';
	import { stableStringify } from '../lib/image/hash.ts';
	import {
		finishItemVariation,
		itemVariationBatches,
		itemVariationFinishQuote
	} from './itemVariations.svelte.ts';
	import { categories, shownCategories } from './slots.ts';
	import { busySlots, doc, store, ui } from './state.svelte.ts';
	import { ChevronRight, TriangleAlert } from './icons.ts';
	import { displayError } from '../lib/i18n.ts';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import { untrack } from 'svelte';

	const variation = untrack(() => ui.newItem.variation);
	const group = untrack(() => ui.newItem.group);
	const openedProject = untrack(() => doc.id);
	let finishOffer = $state(variation?.offer);
	let finishNotice = $state('');
	let busy = $state(false);
	const candidate = $derived(
		variation &&
			itemVariationBatches()
				.find((batch) => batch.id === variation.batchId)
				?.candidates.find((draft) => draft.id === variation.candidateId)
	);
	const m = $derived(store.project?.manifest);
	const all = $derived(m ? categories(m) : []);
	const shown = $derived(m ? shownCategories(m, busySlots(m)) : []);
	const minimumTier = $derived(finishOffer?.tier ?? 0);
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
	async function finishDraft() {
		if (!variation || !canFinish || !finishOffer) return;
		const { batchId, candidateId } = variation;
		const keyRevision = getKeyRevision();
		const stillReviewing = () =>
			ui.sheet === 'finishLook' &&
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
</script>

{#snippet foot()}
	<span class="api-action"
		><button
			class="bu-action btn primary lg"
			data-variant="primary"
			disabled={!canFinish}
			aria-describedby={[
				tierBlocked && 'finish-look-tier',
				finishOffer?.sentBeforeBackup && 'finish-sent-before-backup'
			]
				.filter(Boolean)
				.join(' ') || undefined}
			data-trail="finishLook.finish"
			onclick={() => void finishDraft()}
			>{#if finishOffer?.gens === 0}{t('itemDrafts.keep')}{:else}
				{t('itemDrafts.finishShort', {
					estimate: t('moves.estimate', {
						gens: finishOffer ? formatNumber(finishOffer.gens) : '–'
					})
				})}
			{/if}</button
		></span
	>
{/snippet}

<Sheet
	title={t('itemDrafts.finish', { name: variation?.offer.name ?? '' })}
	onclose={() => (ui.sheet = null)}
	footer={foot}
>
	<TierNotice id="finish-look-tier" {minimumTier} feature={t('newItem.feature')} />
	<div class="form">
		<p class="muted small">{t('itemDrafts.preserve')}</p>
		<div class="field">
			<SlotPicker
				manifest={m}
				categories={all}
				{shown}
				value={group}
				label={t('creation.slot')}
				disabled
				onselect={() => {}}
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
</Sheet>
