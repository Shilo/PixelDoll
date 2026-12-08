<!-- Item details for a held item: the look it has strapped on the back while the character is stowed (Stow, R). Without
     one the item hides while stowed, and Add draws one (priced on the button). With one, each drawn facing shows the
     character's Standing with it, the checks that flag a facing, where it hides, whether the item changed since it was
     drawn, Redraw (priced) and Remove (undoable); with views missing, Draw missing views (priced for those only) leads. A
     drawn look whose save failed offers a free retry. Copy names the toggle "Stow" and explains it in plain words
     ("sheathed", "put away") so each line comes at it from another angle. -->
<script lang="ts">
	import { formatNumber, t } from 'svelte-whisper';
	import { bakedFrame, composeCell } from '../lib/compose/compose.ts';
	import { followView } from '../lib/compose/follow.ts';
	import { stowGaps, stowStale, stowView } from '../lib/compose/stow.ts';
	import { standingMove } from '../lib/equipment/refit.ts';
	import { displayMessage } from '../lib/i18n.ts';
	import { app } from '../lib/app.svelte.ts';
	import { tierDecision } from '../lib/pixellab/plans.ts';
	import type { DirectionName, Item, RigDirection, StowCheck } from '../lib/store/manifest.ts';
	import { displayDirection, displayDirectionInSentence } from './displayDirection.ts';
	import { formatList } from './displayDirectionProblem.ts';
	import { displayMove } from './displayMove.ts';
	import FacingStrip from './FacingStrip.svelte';
	import { LoaderCircle, Trash } from './icons.ts';
	import { doc, isDemo, store, toast, ui, view } from './state.svelte.ts';
	import { message } from '../lib/message.ts';
	import {
		drawStowedLook,
		removeStowedLook,
		retryStowedLook,
		stowBusy,
		stowDrawing,
		stowFocus,
		stowUnsaved
	} from './stowLook.svelte.ts';
	import { stowOffer } from './stowOffer.ts';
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
	let body = $state<HTMLElement>();
	// The stage note's Add opens these details here.
	$effect(() => {
		if (stowFocus.item !== item.id) return;
		stowFocus.item = '';
		open = true;
		requestAnimationFrame(() => body?.scrollIntoView({ block: 'nearest' }));
	});

	const CHECKS: Record<StowCheck, Parameters<typeof t>[0]> = {
		side: 'itemPane.stow.checks.side',
		detached: 'itemPane.stow.checks.detached',
		small: 'itemPane.stow.checks.small',
		length: 'itemPane.stow.checks.length',
		palette: 'itemPane.stow.checks.palette'
	};
	const stow = $derived(item.stow);
	const drawing = $derived(stowDrawing(doc.id, item.id));
	const busy = $derived(stowBusy(doc.id, item.id));
	const unsaved = $derived(stowUnsaved(doc.id, item.id));
	// The plan reads the saved pixels, so it waits for the section to open and follows every saved change.
	const offer = $derived.by(() => {
		void doc.rev;
		return open && store.project && !isDemo() ? stowOffer(store.project, item.id) : null;
	});
	const gens = $derived(offer && 'gens' in offer ? offer.gens : null);
	const tier = $derived(offer && 'gens' in offer ? offer.minimumTier : 0);
	const missing = $derived(stow && offer && 'gens' in offer ? offer.missing : undefined);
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
	const flagged = $derived(Object.values(stow?.checks ?? {}).some((list) => list?.length));
	/** Each facing: the character's Standing with the look, as Play shows it stowed, or nothing when it is missing. */
	const facings = $derived.by(() => {
		void doc.rev;
		const project = view.project ?? store.project;
		if (!open || !stow || !project) return [];
		const m = project.manifest;
		const shown = stowView(followView(project)),
			frame = bakedFrame(shown.manifest);
		return m.rig.directions
			.filter((d) => !d.mirrorOf)
			.map((direction) => {
				const standing = standingMove(m, direction.id);
				const drawn = !!standing && !!stow.layer.cells?.[standing]?.[direction.id]?.[0];
				return {
					direction,
					checks: stow.checks?.[direction.id] ?? [],
					image:
						drawn && standing
							? composeCell(shown, { [item.slot]: item.id }, standing, direction.id, 0, frame, true)
							: null
				};
			});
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
		: !stow
			? { text: t('itemPane.stow.hidden'), tone: 'neutral' }
			: stale
				? { text: t('itemPane.stow.stale'), tone: 'warn' }
				: flagged
					? { text: t('itemPane.stow.needsLook'), tone: 'warn' }
					: undefined}
	bind:open
>
	<div class="window-body stow-body" data-testid="stowed-look" bind:this={body}>
		<p class="muted small">{t('itemPane.stow.hint')}</p>
		{#if stow}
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
				<LoaderCircle size={14} class="spin" aria-hidden="true" />{t('itemPane.stow.drawingHelp')}
			</p>
		{:else if !isDemo()}
			{#if offer && 'error' in offer}<p
					class="bu-notice"
					data-size="compact"
					data-tone="warning"
					role="status"
				>
					{displayMessage(offer.error)}
				</p>{/if}
			{#if tier}<TierNotice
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
			{#if unsaved}<p class="bu-notice" data-size="compact" data-tone="warning">
					{t('itemPane.stow.unsaved')}
				</p>{/if}
			<div class="stow-actions">
				{#if stow}<button
						class="bu-action btn"
						data-variant="quiet"
						disabled={busy}
						data-trail="itemPane.removeStowedLook"
						onclick={() => removeStowedLook(item.id)}
						><Trash size={16} aria-hidden="true" />{t('itemPane.stow.remove')}</button
					>{/if}
				{#if unsaved}<button
						class="bu-action btn"
						data-variant="primary"
						disabled={busy}
						data-trail="itemPane.retryStowedLook"
						onclick={() => void retryStowedLook(item.id)}>{t('itemPane.stow.retrySave')}</button
					>{/if}
				{#if missing}<button
						class="bu-action btn"
						data-variant={unsaved ? 'quiet' : 'primary'}
						disabled={busy || blocked}
						data-trail="itemPane.drawMissingStowedLook"
						onclick={() => drawStowedLook(item.id, missing.gens, missing.dirs)}
					>
						{t('itemPane.stow.drawMissing')}
						<span class="cost">{t('moves.estimate', { gens: formatNumber(missing.gens) })}</span>
					</button>{/if}
				<button
					class="bu-action btn"
					data-variant={stow || unsaved ? 'quiet' : 'primary'}
					disabled={gens == null || busy || blocked}
					data-trail="itemPane.drawStowedLook"
					onclick={() => gens != null && drawStowedLook(item.id, gens)}
				>
					{stow ? t('itemPane.stow.redraw') : t('itemPane.stow.add')}
					{#if gens != null}<span class="cost"
							>{t('moves.estimate', { gens: formatNumber(gens) })}</span
						>{/if}
				</button>
			</div>
		{/if}
	</div>
</WindowSection>

<style>
	.stow-body {
		display: grid;
		gap: 12px;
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
