<script lang="ts">
	import { showUsdFunding } from '../lib/app.svelte.ts';
	import TabHandoff from './TabHandoff.svelte';
	import { displayTabError, displayTabMessage, queueTabBlock } from './tabGuidance.svelte.ts';
	// The Import page of New move and New State (moveImporter.svelte.ts holds its state): the ZIP's moves and States with what
	// importing each does here. The sheet renders the footer (ImportFoot).
	import Sprite from './Sprite.svelte';
	import ReportButton from './ReportButton.svelte';
	import ZipDrop from './ZipDrop.svelte';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import { Ring } from '@shilo/bronze-ui/svelte';
	import { ChevronRight } from './icons.ts';
	import { displayError, displayMessage } from '../lib/i18n.ts';
	import { message } from '../lib/message.ts';
	import type { MoveImportRow } from '../lib/rig/moveImport.ts';
	import { DEFAULT_MOVE } from '../lib/rig/rig.ts';
	import { croppedBacking } from './experience/thumbnails.svelte.ts';
	import { displayMove } from './displayMove.ts';
	import { moveEstimate } from './movePricing.ts';
	import { moveMinimumTier } from './create.ts';
	import { importedMotionOffer } from './importedMotion.ts';
	import { displayDirectionList, formatList } from './displayDirectionProblem.ts';
	import { importableMove as importable, type MoveImporter } from './moveImporter.svelte.ts';
	import {
		doc,
		generationPurchase,
		openImport,
		pendingMoves,
		queueMoves,
		store,
		toast,
		ui,
		withKey
	} from './state.svelte.ts';

	let {
		importer,
		art,
		onreload,
		onqueued
	}: {
		importer: MoveImporter;
		/** What dropped images become, when the page takes images. */
		art?: string;
		onreload?: () => void;
		/** A paid redraw was queued: show its progress. */
		onqueued: () => void;
	} = $props();
	const review = $derived(importer.review);
	const busy = $derived(importer.busy);
	let sourceStatus = $state<HTMLParagraphElement>();
	function retry() {
		sourceStatus?.focus({ preventScroll: true });
		onreload?.();
	}

	const label = (row: MoveImportRow) => displayMove(row.id, review?.clips ?? []);
	const itemNames = (ids: readonly string[]) =>
		ids.map((id) => review?.rec.manifest.items.find((item) => item.id === id)?.name ?? id);
	/** This character's items worn on its other moves that get no frames on an imported one (made later, like any move). */
	function missing(row: MoveImportRow): string[] {
		const m = review?.rec.manifest;
		if (!m) return [];
		return m.items
			.filter(
				(item) =>
					!item.variantOf &&
					item.id !== m.rig.baseItem &&
					!row.items.includes(item.id) &&
					!!item.coverage?.some((cell) => !cell.startsWith(`${DEFAULT_MOVE}/`))
			)
			.map((item) => item.id);
	}

	/** Import's "Use motion" (importedMotion.ts): its price, or why it cannot be bought. */
	function motionOffer(row: MoveImportRow) {
		if (!review) return;
		try {
			// App-side warnings (too little frame room) are shown here; choosing the button generates past them, as
			// "Generate anyway" does in New move.
			const offer = importedMotionOffer(
				review.rec.manifest,
				row,
				review.clips,
				store.project && doc.id === review.projectId ? store.project : undefined
			);
			if (!offer) return;
			if (offer.missing)
				return {
					error: t('moveSheet.startFrom.missingViews', {
						directions: displayDirectionList(offer.missing)
					})
				};
			const { spec, warnings, frames, gens, tier } = offer;
			return { spec, warnings, frames, gens, tier };
		} catch (e) {
			return { error: displayError(e) };
		}
	}
	function useMotion(row: MoveImportRow) {
		const offer = motionOffer(row);
		if (!offer?.spec || !review || !importer.checkSource(review.source)) return;
		const { spec, gens, tier } = offer;
		const { projectId, rec, source } = review;
		const entry = ui.sheet === 'importStates' ? 'states' : 'moves';
		withKey(
			() => {
				if (!importer.checkSource(source)) return;
				const current = store.project?.manifest;
				if (doc.id !== projectId || pendingMoves(projectId).some((entry) => entry.id === spec.id))
					return;
				if (
					!current ||
					current.rig.baseHash !== rec.manifest.rig.baseHash ||
					moveEstimate(current, spec).gens !== gens ||
					moveMinimumTier(current, spec) !== tier
				) {
					if ('files' in source) openImport(entry, source.files);
					else onreload?.();
					toast(message('stateGeneration.changed'), { tone: 'warning', report: false });
					return;
				}
				void queueMoves(projectId, [spec]);
				onqueued();
			},
			tier,
			generationPurchase(row.targetName ?? label(row), Math.ceil(gens))
		);
	}
</script>

<div
	class="import-page"
	role="presentation"
	ondragenter={onreload ? undefined : importer.drop.enter}
	ondragleave={onreload ? undefined : importer.drop.leave}
	ondragover={onreload ? undefined : importer.drop.over}
	ondrop={onreload ? undefined : importer.drop.drop}
>
	{#if onreload}
		<p
			bind:this={sourceStatus}
			tabindex="-1"
			role="status"
			class={busy && !review ? 'remote-status bu-notice' : 'muted small'}
			data-size="compact"
			data-tone="neutral"
		>
			{#if busy && !review}
				<Ring size={16} />
				{t('import.preparing')}
			{:else}
				{review
					? t('moveImport.pixelLabSourceName', { name: review.sourceName })
					: t('moveImport.pixelLabSource')}
			{/if}
		</p>
	{:else}
		<ZipDrop
			{busy}
			dragging={importer.dragging}
			intro={t('moveImport.intro')}
			compact={!!review}
			{art}
			onfiles={(files) => void importer.read(files)}
		/>
	{/if}
	{#if importer.error}<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
			{displayTabMessage(importer.error)}{#if importer.cause}<ReportButton
					error={importer.cause}
				/>{/if}
		</p>{/if}
	{#if !review}
		{#if !onreload}<p class="faint small">{t('moveImport.editHint')}</p>{/if}
	{:else}
		{@const fit = review.plan.fit}
		<p
			class="bu-notice"
			data-size="compact"
			data-tone={fit.same ? 'neutral' : 'warning'}
			role="status"
		>
			{fit.same
				? fit.differing
					? t('moveImport.fit.near', { count: fit.differing })
					: fit.shift
						? t('moveImport.fit.shifted')
						: t('moveImport.fit.same')
				: fit.reason === 'directions'
					? t('moveImport.fit.directions')
					: t('moveImport.fit.body')}
		</p>
		{#if !importer.rows.length}<p class="muted">
				{t(onreload ? 'moveImport.pixelLabEmpty' : 'moveImport.empty')}
			</p>{/if}
		{#each importer.warnings as warning, i (i)}
			<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
				{typeof warning === 'string' ? warning : displayMessage(warning)}
			</p>
		{/each}
	{/if}
	{#if onreload && !busy && importer.retry}
		<button class="bu-action btn retry" data-variant="outline" onclick={retry}>
			{t('common.tryAgain')}
		</button>
	{/if}
	{#if review}
		<ul class="rows">
			{#each importer.rows as row (row.id)}
				{@const image = review.frames.get(row.id)}
				{@const offer = row.action === 'motion' ? motionOffer(row) : undefined}
				{@const funding = !!offer?.gens && !offer.error && showUsdFunding()}
				<li class="row">
					<span class="thumb"
						><Sprite
							img={image ?? null}
							k={image ? croppedBacking(48, image, ui.dpr) : 1}
							fitToBox={!!image && (image.w > 48 || image.h > 48)}
							label={t('moves.preview', { move: label(row) })}
						/></span
					>
					<span class="text">
						{#if importable(row)}
							<label class="check"
								><input
									type="checkbox"
									checked={importer.chosen.includes(row.id)}
									disabled={busy}
									onchange={(e) => importer.toggle(row.id, e.currentTarget.checked)}
								/><b>{label(row)}</b></label
							>
						{:else}<b>{label(row)}</b>{/if}
						<span class="muted small"
							>{t(row.kind === 'state' ? 'moveImport.state' : 'moveImport.move')} · {t(
								'moves.frames',
								{ count: row.cells }
							)}</span
						>
						<span class="small">
							{#if row.action === 'add'}{t('moveImport.row.add')}
							{:else if row.action === 'copy'}{t('moveImport.row.copy', {
									name: row.targetName ?? row.targetId
								})}
							{:else if row.action === 'present'}{t('moveImport.row.present')}
							{:else if row.action === 'motion'}{t('moveImport.row.motion')}
							{:else}{t(
									row.kind === 'state'
										? 'moveImport.row.stateUnavailable'
										: 'moveImport.row.unavailable'
								)}{/if}
						</span>
						{#if importable(row)}
							{@render equipment('moveImport.row.items', itemNames(row.items))}
							{@render equipment('moveImport.row.left', row.left)}
							{@render equipment('moveImport.row.missing', itemNames(missing(row)))}
						{/if}
						{#if offer}
							{#if offer.error}<span class="bu-notice" data-size="compact" data-tone="warning"
									>{offer.error}</span
								>
							{:else}
								{#each offer.warnings ?? [] as warning (warning.id)}<span
										class="bu-notice"
										data-size="compact"
										data-tone="warning">{displayError(warning)}</span
									>{/each}
								<button
									class="bu-action btn motion"
									data-variant="outline"
									disabled={busy}
									data-trail="importMoves.useMotion"
									aria-describedby={funding ? `import-motion-funding-${row.id}` : undefined}
									onclick={() => useMotion(row)}
									>{offer.warnings?.length
										? t('moveSheet.checkpoint.generateAnyway', {
												move: row.targetName ?? label(row)
											})
										: t('moveImport.useMotion', { move: row.targetName ?? label(row) })}<span
										class="cost"
										>{t('moves.frames', { count: offer.frames ?? 0 })} · {t('moves.estimate', {
											gens: formatNumber(Math.ceil(offer.gens ?? 0))
										})}</span
									></button
								>
								{#if funding}<span class="muted small" id={`import-motion-funding-${row.id}`}
										>{t('tierNotice.usdFunding')}</span
									>{/if}
							{/if}
						{/if}
					</span>
				</li>
			{/each}
		</ul>
		{#if importer.blocked}<p
				class="bu-notice"
				data-size="compact"
				data-tone="warning"
				role="status"
			>
				{displayTabError(importer.blocked)}
			</p>
			{#if queueTabBlock(importer.blocked)}<TabHandoff />{/if}
		{/if}
	{/if}
</div>

{#snippet equipment(
	key: 'moveImport.row.items' | 'moveImport.row.left' | 'moveImport.row.missing',
	names: string[]
)}
	{#if onreload && names.length > 3}
		<details class="disclosure muted small">
			<summary>
				<ChevronRight size={14} />
				{t(key, { items: t('import.count.separateItems', { count: names.length }) })}
			</summary>
			<span>{formatList(names)}</span>
		</details>
	{:else if names.length}
		<span class="muted small">{t(key, { items: formatList(names) })}</span>
	{/if}
{/snippet}

<style>
	.import-page {
		display: grid;
		gap: 12px;
		min-width: 0;
	}
	.remote-status {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.retry {
		justify-self: start;
	}
	.rows {
		display: grid;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.row {
		display: flex;
		gap: 12px;
		align-items: flex-start;
		min-width: 0;
	}
	.thumb {
		flex: none;
		display: grid;
		place-items: center;
		width: 48px;
		height: 48px;
	}
	.text {
		display: grid;
		gap: 2px;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.check {
		align-items: center;
	}
	.motion {
		justify-self: start;
		margin-top: 6px;
		min-height: 44px;
		gap: 8px;
	}
</style>
