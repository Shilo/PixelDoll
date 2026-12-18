<script lang="ts">
	import { showUsdFunding } from '../lib/app.svelte.ts';
	import { Ring } from '@shilo/bronze-ui/svelte';
	import { currentItemDrawing } from './settingsDefaults.svelte.ts';
	import Stage from './Stage.svelte';
	import Sheet from './Sheet.svelte';
	import { formatNumber, getLocale, t } from 'whisper-i18n/svelte';
	import { intl } from 'whisper-i18n';
	import { displayMessage, displayNestedMessage } from '../lib/i18n.ts';
	import { sameMessage } from '../lib/message.ts';
	import type { Item } from '../lib/store/manifest.ts';
	// B10 (T1 P1-1): a worn item missing frames for the shown view would silently vanish there. Say so, with one action to fix it.
	import { missingAt, moveDirs } from '../lib/dress/dress.ts';
	import { unposedItemMoves } from './create.ts';
	import { itemOfferAccess } from './itemOfferAccess.ts';
	import { setupRedoMoves } from '../lib/rig/setup.ts';
	import { extendable } from './movePricing.ts';
	import { fitMethodLabel, hasOtherWays, quickFitOffer } from './itemFitLabels.ts';
	import { openerLabel } from './openerLabel.ts';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { redrawItem } from './redrawItem.ts';
	import { displayMove } from './displayMove.ts';
	import { displayDirectionInSentence } from './displayDirection.ts';
	import {
		activeStoredProject,
		ui,
		doc,
		store,
		isDemo,
		moving,
		queueQuickFit,
		toast,
		openItemGeneration,
		pendingMoves,
		openCopyForSelf,
		shared,
		copyFromSource,
		openNewCharacter
	} from './state.svelte.ts';
	import { TriangleAlert } from './icons.ts';
	import TierNotice from './TierNotice.svelte';
	import PoseIssues from './PoseIssues.svelte';
	import { default as ApiPeek } from './ApiPeek.svelte';
	import { movePlan } from './apiPlans.ts';

	const m = $derived(store.project?.manifest);
	const record = $derived(activeStoredProject());
	const moveRefs = $derived(m?.rig.animations ?? []);
	const anim = $derived(m?.rig.animations.find((a) => a.id === ui.anim));
	const views = $derived(m && anim ? (ui.all ? moveDirs(m, anim.id) : [ui.dir]) : []);
	const missing = $derived.by(() => {
		if (!m || !anim) return [];
		return [...new Set(views.flatMap((d) => missingAt(m, doc.items, anim.id, d)))];
	});
	const move = $derived(anim ? displayMove(anim.id, moveRefs) : '');
	const names = $derived(
		intl('ListFormat', { type: 'conjunction' }, getLocale()).format(
			missing.map((item) => item.name)
		)
	);
	const fitItems = $derived(
		missing.filter((item) => !pendingMoves(doc.id, item.id).some((spec) => spec.id === anim?.id))
	);
	// The note describes the preview, but making frames completes the eligible views of the move.
	const poseOffer = $derived(
		m && anim
			? quickFitOffer(
					m,
					fitItems.map((item) => item.id),
					anim.id,
					currentItemDrawing(),
					{ redo: setupRedoMoves(record), images: store.project?.images, record }
				)
			: null
	);
	const poseSpecs = $derived(poseOffer?.requested ?? []);
	const hasWays = $derived(
		m &&
			anim &&
			hasOtherWays(
				m,
				missing.map((item) => item.id),
				anim.id,
				{ images: store.project?.images, record }
			)
	);
	const poseItems = $derived(new Set(poseSpecs.flatMap((spec) => spec.items)));
	// An offer covers only the views it can make. A shown view that it leaves out (no rest joints, no design) still
	// needs a way on of its own, as it did before the note priced the whole move.
	const shownDirs = (item: Item) => {
		if (!m || !anim) return [];
		const worn = { [item.slot]: item.id };
		return [
			...new Set(
				views
					.filter((dir) => missingAt(m, worn, anim.id, dir).some((i) => i.id === item.id))
					.map((dir) => m.rig.directions.find((d) => d.id === dir)?.mirrorOf ?? dir)
			)
		];
	};
	const partialItems = $derived(
		m && anim
			? missing.filter((item) => {
					const specs = poseSpecs.filter((spec) => spec.items.includes(item.id));
					if (!specs.length) return false;
					const dirs = new Set(specs.flatMap((spec) => spec.dirs ?? []));
					return shownDirs(item).some((dir) => !dirs.has(dir));
				})
			: []
	);
	// The move on stage was kept without poses where these items are missing: no offer for those items, only the way on.
	// An offered item's own offer names the same views, so each sentence is shown once.
	const unposedByItem = $derived(
		m && anim
			? missing.flatMap((item) =>
					unposedItemMoves(m, item.id, currentItemDrawing(), setupRedoMoves(record))
						.filter((entry) => entry.move === anim.id)
						.map((entry) => ({ id: item.id, note: entry.note }))
				)
			: []
	);
	const unposedIds = $derived(new Set(unposedByItem.map((entry) => entry.id)));
	const unposedNotes = $derived(
		unposedByItem
			.map((entry) => entry.note)
			.filter((note, i, all) => all.findIndex((other) => sameMessage(note, other)) === i)
			.filter((note) => !(poseOffer?.unposed ?? []).some((other) => sameMessage(note, other)))
	);
	// Items the note neither offers nor explains, and items whose offer leaves out a shown view, get their own way on.
	const otherMissing = $derived([
		...fitItems.filter((item) => !poseItems.has(item.id) && !unposedIds.has(item.id)),
		...partialItems
	]);
	const freeCopy = $derived(missing.find((i) => shared.free[i.id]));
	const remake = $derived(otherMissing.find((i) => i.prompt));
	const copyOnly = $derived(!!m && !!remake?.copiedFrom && !extendable(m, remake.id));
	const poseAccess = $derived(itemOfferAccess(m, poseOffer?.specs ?? [], record));
	const poseTier = $derived(poseAccess.minimumTier);
	const poseBlocked = $derived(!!poseAccess.error);
	const poseFunding = $derived(!!poseOffer?.gens && !poseBlocked && showUsdFunding());
	const busy = $derived(
		!!moving.spec &&
			moving.projectId === doc.id &&
			moving.spec.id === anim?.id &&
			!moving.done &&
			!moving.error &&
			missing.some((item) => moving.spec?.items.includes(item.id)) &&
			!poseSpecs.some((spec) => spec.items.every((id) => !moving.spec?.items.includes(id)))
	);

	function makePose() {
		if (!poseOffer?.specs.length || !anim || poseBlocked || ui.waitingForTab) {
			toast(poseOffer?.error || poseAccess.error || t('common.unavailable'), {
				tone: 'warning',
				report: false
			});
			return;
		}
		queueQuickFit(doc.id, anim.id, poseOffer.specs, poseTier);
	}
</script>

<Sheet
	title={t('studio.titleInspectCharacter')}
	onclose={() => (ui.sheet = null)}
	className="inspection-sheet"
	wide
>
	{#snippet developer()}
		<ApiPeek
			targets={missing.length && !busy && !isDemo() && !freeCopy?.copiedFrom && poseSpecs.length > 0
				? [
						{
							scope: 'equipment-missing-move',
							label: t('stageNote.labelMakeMissingEquipmentFrames'),
							plan: m
								? (poseOffer?.specs ?? []).flatMap((spec) =>
										movePlan(record ?? { manifest: m }, spec)
									)
								: []
						}
					]
				: []}
		/>
	{/snippet}
	<div class="inspection-stage">
		<Stage />
		{#if missing.length}
			<div class="stage-note" role="status">
				<div class="stage-note-summary">
					<TriangleAlert size={14} aria-hidden="true" />
					<span
						>{t(ui.all ? 'stageNote.missingFrames' : 'stageNote.missingFrameViews', {
							names,
							count: missing.length,
							move,
							direction: displayDirectionInSentence(ui.dir)
						})}</span
					>
				</div>
				{#if busy}
					<button
						class="bu-action btn sm"
						data-variant="outline"
						onclick={() => (ui.sheet = 'move')}><Ring size={18} />{t('stageNote.making')}</button
					>
				{:else if isDemo()}
					<button
						class="bu-action btn sm"
						data-variant="outline"
						data-trail="stageNote.makeYourOwn"
						onclick={openNewCharacter}>{t('stageNote.makeYourOwn')}</button
					>
				{:else if freeCopy?.copiedFrom}
					<!-- An exact copy whose source item gained these frames since: copied over for free, not made again. -->
					<button
						class="bu-action btn sm primary"
						data-variant="primary"
						disabled={!!shared.adding}
						onclick={() => copyFromSource(freeCopy.id)}
						>{t('itemPane.copyFrom', { name: freeCopy.copiedFrom.name })}
						<span class="cost">{t('common.free')}</span></button
					>
				{:else if hasWays || unposedNotes.length || remake || poseOffer?.error}
					{#if poseSpecs.length}
						<span class="api-action"
							><button
								class="bu-action btn sm primary"
								data-variant="primary"
								disabled={ui.waitingForTab || !poseOffer?.specs.length || poseBlocked}
								aria-describedby={poseBlocked
									? 'stage-pose-tier'
									: poseFunding
										? 'stage-pose-funding'
										: undefined}
								onclick={makePose}
								>{t('itemGeneration.methodOnMove', {
									move,
									method: poseOffer?.specs.length
										? fitMethodLabel(poseOffer, currentItemDrawing())
										: t('itemGeneration.open')
								})}
								<span class="cost"
									>{poseOffer?.gens == null
										? t('common.unavailable')
										: t('stageNote.estimate', {
												count: poseOffer.gens,
												n: formatNumber(poseOffer.gens)
											})}</span
								></button
							></span
						>
						{#if poseFunding}<span id="stage-pose-funding">{t('tierNotice.usdFunding')}</span>{/if}
						{#if poseOffer?.reviewsInTurn}<span>{t('itemGeneration.reviewsInTurn')}</span>{/if}
						{#each poseOffer?.unposed ?? [] as note, i (i)}<span>{displayNestedMessage(note)}</span
							>{/each}
						<PoseIssues issues={poseOffer?.poseIssues ?? []} />
						{#if poseTier}<TierNotice
								id="stage-pose-tier"
								minimumTier={poseTier}
								feature={t('stageNote.makingMissingFrames')}
							/>{/if}
					{/if}
					{#if poseOffer?.error}<span role="status">{displayMessage(poseOffer.error)}</span>
					{:else if poseAccess.error && !poseTier}<span role="status">{poseAccess.error}</span>{/if}
					{#if hasWays}<button
							class="bu-action btn sm"
							data-variant="outline"
							onclick={() => {
								ui.returnTo = null;
								openItemGeneration(
									anim!.id,
									missing.map((item) => item.id)
								);
							}}>{openerLabel(t('itemGeneration.otherWays'))}<SurfaceChevron /></button
						>{/if}
					{#each unposedNotes as note, i (i)}<span>{displayNestedMessage(note)}</span>{/each}
					{#if remake?.standing && !copyOnly}
						<button
							class="bu-action btn sm"
							data-variant="outline"
							onclick={() => (ui.sheet = 'setup')}>{t('setup.title')}</button
						>
					{:else if remake}
						<!-- A copy without its own standing design cannot be posed onto more moves: make one for this character. -->
						<button
							class="bu-action btn sm"
							data-variant="outline"
							onclick={() => (copyOnly ? openCopyForSelf(remake) : redrawItem(remake))}
							>{copyOnly ? t('itemMenu.remake') : t('itemMenu.newVersion')}</button
						>
					{/if}
				{/if}
			</div>
		{/if}
	</div>
</Sheet>

<style>
	.stage-note {
		flex-wrap: wrap;
		overflow-wrap: anywhere;
	}
	.stage-note-summary {
		display: flex;
		align-items: baseline;
		gap: 8px;
	}
	.stage-note-summary,
	.stage-note > span:not(.api-action) {
		flex-basis: 100%;
		min-inline-size: 0;
	}
	.stage-note-summary :global(svg) {
		flex: none;
		align-self: center;
	}
	.stage-note .btn {
		block-size: auto;
		min-block-size: calc(var(--ctl-h) - 4px);
		max-inline-size: 100%;
		padding-block: 6px;
		line-height: 1.3;
		white-space: normal;
	}
	.stage-note .cost {
		white-space: nowrap;
	}
	@media (pointer: coarse) {
		.stage-note .btn {
			min-block-size: 44px;
		}
	}
</style>
