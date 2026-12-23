<!-- Item details for a held item: the look it has strapped on the back while the character is stowed (Stow, R). Without
     one the item hides while stowed, and Add draws one (priced on the button). With one, each drawn facing shows the
     character's Standing with it, the checks that flag a facing, where it hides, whether the item changed since it was
     drawn, Redraw (priced; one call draws the whole item again) and Remove (undoable). A drawn look that is not saved
     offers a free retry or a discard, or a choice when the item changed meanwhile; until then nothing new can be bought.
     Keep in hand leaves the item in the hand instead; its look waits, out of the way. Copy names the toggle "Stow" and explains it in plain words
     ("sheathed", "put away") so each line comes at it from another angle. -->
<script lang="ts">
	import { Ring } from '@shilo/bronze-ui/svelte';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import { bakedFrame, composeCell } from '../lib/compose/compose.ts';
	import { followView } from '../lib/compose/follow.ts';
	import { knownStowChecks, stowGaps, stowStale, stowView } from '../lib/compose/stow.ts';
	import { standingMove } from '../lib/equipment/refit.ts';
	import { displayMessage } from '../lib/i18n.ts';
	import { app } from '../lib/app.svelte.ts';
	import { tierDecision } from '../lib/pixellab/plans.ts';
	import type { DirectionName, Item, RigDirection, StowCheck } from '../lib/store/manifest.ts';
	import { displayDirection, displayDirectionInSentence } from './displayDirection.ts';
	import { formatList } from './displayDirectionProblem.ts';
	import { displayMove } from './displayMove.ts';
	import FacingStrip from './FacingStrip.svelte';
	import { cropAll } from './model.ts';
	import { Trash } from './icons.ts';
	import { doc, isDemo, setKeepInHand, store, toast, ui, view } from './state.svelte.ts';
	import { message } from '../lib/message.ts';
	import {
		drawStowedLook,
		removeStowedLook,
		settleKept,
		stowBusy,
		stowDrawing,
		stowKept
	} from './stowLook.svelte.ts';
	import { stowOffer, stowVersion } from './stowOffer.ts';
	import TierNotice from './TierNotice.svelte';
	import {
		canLaunchUnifiedEditor,
		editorLock,
		launchUnifiedEditor,
		stowEditIntent
	} from './unifiedEditorLaunch.svelte.ts';
	import WindowSection from './WindowSection.svelte';

	let { item }: { item: Item } = $props();
	let open = $state(false);

	const CHECKS: Record<StowCheck, Parameters<typeof t>[0]> = {
		detached: 'itemPane.stow.checks.detached',
		length: 'itemPane.stow.checks.length',
		palette: 'itemPane.stow.checks.palette',
		frame: 'itemPane.stow.checks.frame'
	};
	const stow = $derived(item.stow);
	const drawing = $derived(stowDrawing(doc.id, item.id));
	const busy = $derived(stowBusy(doc.id, item.id));
	const kept = $derived(stowKept(doc.id, item.id));
	const inHand = $derived.by(() => {
		void doc.rev;
		return item.keepInHand === true;
	});
	/** The item as shown here: "Use new drawing" replaces this and nothing newer. */
	const shown = $derived.by(() => {
		void doc.rev;
		return kept && store.project ? stowVersion(store.project.manifest, item) : undefined;
	});
	const conflict = $derived(!!kept && kept.drawnFrom !== shown);
	// The plan reads the saved pixels, so it waits for the section to open and follows every saved change. Nothing is
	// offered while the item stays in the hand.
	const offer = $derived.by(() => {
		void doc.rev;
		return open && !inHand && store.project && !isDemo() ? stowOffer(store.project, item.id) : null;
	});
	const gens = $derived(offer && 'gens' in offer ? offer.gens : null);
	const tier = $derived(offer && 'gens' in offer ? offer.minimumTier : 0);
	/** Beside the price: where the saved look (else a full draw) hides, per facing as Play shows it, and the moves it
	 *  places approximately. */
	const reach = $derived.by(() => {
		const rig = store.project?.manifest.rig;
		if (!rig || !offer || !('gens' in offer)) return null;
		const moves = rig.animations;
		const names = (ids: readonly string[]) =>
			formatList(
				ids.map((id) => displayMove(id, moves)),
				'conjunction'
			);
		const { hidden, approximate } = offer.reach;
		return {
			hidden: stowGaps(rig, hidden).map(({ moves: ids, directions }) =>
				directions.length
					? t('itemPane.stow.hiddenFacing', {
							moves: names(ids),
							directions: formatList(
								directions.map((dir) => displayDirectionInSentence(dir)),
								'conjunction'
							)
						})
					: t('itemPane.stow.hiddenIn', { moves: names(ids) })
			),
			approximate: approximate.length ? names(approximate) : ''
		};
	});
	/** Drawn from held art the item no longer has (redrawn or edited since): flagged, Redraw matches it again. */
	const stale = $derived.by(() => {
		void doc.rev;
		return !!stow && !!store.project && stowStale(store.project.manifest, item);
	});
	const blocked = $derived(tierDecision(app.balance, { required: tier }).kind === 'required');
	const flagged = $derived(
		Object.values(stow?.checks ?? {}).some((list) => knownStowChecks(list).length)
	);
	/** Each facing: the character's Standing with the look, as Play shows it stowed, or nothing when it is missing. */
	const facings = $derived.by(() => {
		void doc.rev;
		const project = view.project ?? store.project;
		if (!open || !stow || !project) return [];
		const m = project.manifest;
		const shown = stowView(followView(project)),
			frame = bakedFrame(shown.manifest);
		const views = m.rig.directions
			.filter((d) => !d.mirrorOf)
			.map((direction) => {
				const standing = standingMove(m, direction.id);
				const drawn = !!standing && !!stow.layer.cells?.[standing]?.[direction.id]?.[0];
				return {
					direction,
					checks: knownStowChecks(stow.checks?.[direction.id]),
					image:
						drawn && standing
							? composeCell(shown, { [item.slot]: item.id }, standing, direction.id, 0, frame, true)
							: null
				};
			});
		// The baked frame is padded for every item, so the figure would be tiny: cut all facings to one shared box.
		const cropped = cropAll(views.flatMap(({ image }) => image ?? []));
		return views.map((shown) => ({ ...shown, image: shown.image && cropped.shift()! }));
	});
	const facing = (dir: DirectionName) => facings.find(({ direction }) => direction.id === dir);
	const first = $derived(facings.find(({ image }) => image)?.image);
	const k = $derived(
		first ? Math.max(1, Math.ceil((64 / Math.max(first.w, first.h)) * ui.dpr)) : 1
	);
	/** Under a facing's name: missing art, then each check that flagged it. */
	function flags(dir: DirectionName) {
		const shown = facing(dir);
		if (!shown) return;
		const notes = shown.checks.map((check) => t(CHECKS[check]));
		if (!shown.image) notes.unshift(t('itemPane.stow.missing'));
		return notes.join(' · ') || undefined;
	}
	// The strip opens the image editor on the stowed look with every drawn facing in it, starting on the one pressed (the
	// first drawn one for a missing facing). Saving keeps only the frames edited, as an undoable item edit.
	function editFacing(dir: DirectionName) {
		const lock =
			editorLock(doc.id) ||
			(busy || !canLaunchUnifiedEditor({ projectId: doc.id, itemId: item.id, tool: 'pencil' })
				? t('imageEditor.unified.unavailable')
				: '');
		const intent = lock
			? undefined
			: [dir, ...facings.map(({ direction }) => direction.id)]
					.map((candidate) => stowEditIntent(item.id, candidate))
					.find(Boolean);
		if (!intent || !launchUnifiedEditor(intent))
			toast(lock || message('imageEditor.unified.unavailable'), { tone: 'warning' });
	}
</script>

<WindowSection
	label={t('itemPane.stow.section')}
	state={drawing
		? { text: t('itemPane.stow.drawing'), tone: 'neutral' }
		: kept
			? { text: t('itemPane.stow.notSaved'), tone: 'warn' }
			: inHand
				? { text: t('itemPane.stow.staysInHand'), tone: 'neutral' }
				: !stow
					? { text: t('itemPane.stow.hidden'), tone: 'neutral' }
					: stale
						? { text: t('itemPane.stow.stale'), tone: 'warn' }
						: flagged
							? { text: t('itemPane.stow.needsLook'), tone: 'warn' }
							: undefined}
	bind:open
>
	<div class="window-body stow-body" data-testid="stowed-look">
		<p class="muted small">{t(inHand ? 'itemPane.stow.keepInHandHelp' : 'itemPane.stow.hint')}</p>
		<label class="switch-row bu-check">
			<span>{t('itemPane.stow.keepInHand')}</span>
			<input
				class="bu-switch"
				type="checkbox"
				role="switch"
				checked={inHand}
				data-trail="itemPane.keepInHand"
				onchange={(event) => setKeepInHand(item.id, event.currentTarget.checked)}
			/>
		</label>
		{#if inHand}
			{#if stow}<p class="faint small">{t('itemPane.stow.lookWaits')}</p>{/if}
		{:else if stow}
			<FacingStrip
				label={t('itemPane.stow.section')}
				directions={facings.map(({ direction }) => direction)}
				image={(direction: RigDirection) => facing(direction.id)?.image}
				drawn={(direction: RigDirection) => !!facing(direction.id)?.image}
				name={item.name}
				artLabel={(dir) =>
					t('itemPane.stow.preview', { name: item.name, direction: displayDirection(dir) })}
				tile={64}
				{k}
				empty={t('itemPane.stow.missing')}
				onopen={(dir) => () => editFacing(dir)}
				editLabel={(dir) => t('itemPane.stow.edit', { direction: displayDirection(dir) })}
				flag={flags}
			/>
			{#if stale}<p class="bu-notice" data-size="compact" data-tone="warning">
					{t('itemPane.stow.staleHelp', { name: item.name })}
				</p>{/if}
			{#if flagged}<p class="faint small">{t('itemPane.stow.checksNote')}</p>{/if}
		{:else}
			<p class="muted small">{t('itemPane.stow.hiddenHelp')}</p>
		{/if}
		{#if drawing}
			<p class="small stow-progress" role="status">
				<Ring size={14} />{t('itemPane.stow.drawingHelp')}
			</p>
		{:else if (!inHand || kept) && !isDemo()}
			<!-- While the item stays in the hand, only a paid drawing that still has to be saved is left to settle. -->
			{#if offer && 'error' in offer}<p
					class="bu-notice"
					data-size="compact"
					data-tone="warning"
					role="status"
				>
					{displayMessage(offer.error)}
				</p>{/if}
			{#if tier && !kept}<TierNotice
					id="item-stow-tier-{item.id}"
					minimumTier={tier}
					feature={t('itemPane.stow.section')}
				/>{/if}
			{#each reach?.hidden ?? [] as line (line)}<p
					class="bu-notice"
					data-size="compact"
					data-tone="warning"
				>
					{line}
				</p>{/each}
			{#if reach?.approximate}<p class="faint small">
					{t('itemPane.stow.approximate', { moves: reach.approximate })}
				</p>{/if}
			{#if kept}<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
					{conflict ? t('itemPane.stow.conflict', { name: item.name }) : t('itemPane.stow.unsaved')}
				</p>{/if}
			{#if stow && !kept}<p class="faint small">{t('itemPane.stow.redrawHelp')}</p>{/if}
			<div class="stow-actions">
				{#if stow && !kept}<button
						class="bu-action btn"
						data-variant="quiet"
						disabled={busy}
						data-trail="itemPane.removeStowedLook"
						onclick={() => removeStowedLook(item.id)}
						><Trash size={16} aria-hidden="true" />{t('itemPane.stow.remove')}</button
					>{/if}
				{#if kept}
					<button
						class="bu-action btn"
						data-variant="quiet"
						disabled={busy}
						data-trail="itemPane.discardStowedLook"
						onclick={() => void settleKept(kept, 'discard')}
						>{conflict ? t('itemPane.stow.keepMine') : t('itemPane.stow.discard')}</button
					>
					<button
						class="bu-action btn"
						data-variant="primary"
						disabled={busy}
						data-trail="itemPane.retryStowedLook"
						onclick={() => void settleKept(kept, 'save', shown)}
						>{conflict ? t('itemPane.stow.useNew') : t('itemPane.stow.retrySave')}</button
					>
				{:else}
					<button
						class="bu-action btn"
						data-variant={stow ? 'quiet' : 'primary'}
						disabled={gens == null || busy || blocked}
						data-trail="itemPane.drawStowedLook"
						onclick={() => gens != null && drawStowedLook(item.id, gens)}
					>
						{stow ? t('itemPane.stow.redraw') : t('itemPane.stow.add')}
						{#if gens != null}<span class="cost"
								>{t('moves.estimate', { gens: formatNumber(gens) })}</span
							>{/if}
					</button>
				{/if}
			</div>
		{/if}
	</div>
</WindowSection>

<style>
	.stow-body {
		display: grid;
		gap: 12px;
	}
	.switch-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		min-height: 44px;
		font-size: var(--fs-sm);
	}
	.stow-progress {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 0;
	}
	.stow-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 8px;
	}
	.stow-actions .btn {
		min-height: 44px;
	}
</style>
