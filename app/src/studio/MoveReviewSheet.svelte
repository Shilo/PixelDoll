<script lang="ts">
	import { ownerGuidance } from './tabGuidance.svelte.ts';
	import TabHandoff from './TabHandoff.svelte';
	import { currentItemDrawing } from './settingsDefaults.svelte.ts';
	import { onMount, tick, untrack } from 'svelte';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import ProblemNotice from './ProblemNotice.svelte';
	import PoseIssues from './PoseIssues.svelte';
	import Sheet from './Sheet.svelte';
	import DirectionCompass from './DirectionCompass.svelte';
	import PromptLine from './PromptLine.svelte';
	import Sprite from './Sprite.svelte';
	import ItemGenerationList, {
		quoteRows,
		type ItemGenerationRow
	} from './ItemGenerationList.svelte';
	import ItemFitPicker from './ItemFitPicker.svelte';
	import ItemGenerationFooter from './ItemGenerationFooter.svelte';
	import { ChevronLeft, ChevronRight, Pause, Play } from './icons.ts';
	import { displayDirection } from './displayDirection.ts';
	import { displayMove } from './displayMove.ts';
	import { formatList } from './displayDirectionProblem.ts';
	import { bodyQualityNote } from './model.ts';
	import { croppedBacking } from './experience/thumbnails.svelte.ts';
	import { readMoveCandidateImages, skeletonMoveReview, unposedItemMoves } from './create.ts';
	import { setupRedoMoves } from '../lib/rig/setup.ts';
	import { pickedOffers } from './itemGeneration.ts';
	import { clipFitOffers } from './itemFitLabels.ts';
	import { itemOfferAccess } from './itemOfferAccess.ts';
	import { pendingClipItems } from './savedClipItemGeneration.ts';
	import { stableStringify } from '../lib/image/hash.ts';
	import {
		builtInMotion,
		moveAnimationModel,
		moveFrames,
		moveTemplate,
		nativeMoveTemplate,
		rigMoveActions
	} from './movePricing.ts';
	import { DEFAULT_MOVE } from '../lib/rig/rig.ts';
	import { savedMoveAction } from './moveActions.ts';
	import { moveTemplatePrompt } from './moveAnimationOptions.ts';
	import {
		moveCandidateHasStructuralFailure,
		moveCandidateInput,
		movePlaybackChanged
	} from './replaceMove.ts';
	import { formDrafts } from './formDrafts.ts';
	import {
		activeStoredProject,
		doc,
		generationPurchase,
		moveReviewBlocked,
		openItemGeneration,
		openProject,
		queueMoves,
		refreshMoveReviews,
		saveReviewedMove,
		store,
		toast,
		ui,
		openNewMove,
		withKey
	} from './state.svelte.ts';
	import { app } from '../lib/app.svelte.ts';
	import { tierDecision } from '../lib/pixellab/plans.ts';
	import { displayNestedMessage, errorMessage } from '../lib/i18n.ts';
	import { flipH } from '../lib/rig/mirror.ts';
	import { loadProject } from '../lib/store/project.ts';
	import type { Img } from '../lib/image/png.ts';
	import type { ImageReference } from '../lib/image/reference.ts';
	import type { DirectionName, ItemDrawing } from '../lib/rig/rig.ts';

	const projectId = untrack(() => doc.id);
	const id = untrack(() => ui.moveReview);
	const candidate = untrack(() =>
		Object.hasOwn(store.moveReviews, id) ? store.moveReviews[id] : undefined
	);
	const reviewPrompt = candidate
		? nativeMoveTemplate(candidate.spec) || moveTemplate(candidate.spec)
			? candidate.spec.animation?.templatePrompt
			: (candidate.spec.text ??
				moveTemplatePrompt(candidate.spec.action ?? id, !!candidate.spec.animation?.loop))
		: undefined;
	const project = $derived(doc.id === projectId ? store.project : null);
	const manifest = $derived(project?.manifest);
	const record = $derived(activeStoredProject(projectId));
	const name = $derived(displayMove(id, [...(manifest?.rig.animations ?? []), id]));
	const directions = $derived.by(() => {
		if (!manifest || !candidate) return [];
		return manifest.rig.directions.filter(
			({ id, mirrorOf }) =>
				candidate.cells[id]?.some(Boolean) || (mirrorOf && candidate.cells[mirrorOf]?.some(Boolean))
		);
	});
	let direction = $state<DirectionName | null>(null);
	const facing = $derived(
		direction ?? directions.find(({ id }) => candidate?.dirs.includes(id))?.id ?? directions[0]?.id
	);
	const mirrors = $derived(
		Object.fromEntries(directions.flatMap(({ id, mirrorOf }) => (mirrorOf ? [[id, mirrorOf]] : [])))
	);
	const playlist = candidate?.animation.frames ?? [];
	let frame = $state(0);
	let playing = $state(!matchMedia('(prefers-reduced-motion: reduce)').matches);
	let images = $state.raw<Map<string, Img> | null>(null);
	let busy = $state(false);
	let itemsStep = $state(false);
	let acceptedInput = $state<string>();
	let error = $state<unknown>();
	let selected = $state<string[]>([]);
	const savedDrawing = $derived(currentItemDrawing());
	let picked = $state<ItemDrawing>();
	const choice = $derived(picked ?? savedDrawing);
	let overrides = $state<Partial<Record<string, ItemDrawing>>>({});
	let itemList = $state<HTMLDivElement>();
	const currentImage = $derived.by(() => {
		const cell = playlist[frame]?.cell;
		if (!facing || cell == null || !images || !candidate) return null;
		const stored = images.get(candidate.cells[facing]?.[cell] ?? '');
		if (stored) return stored;
		const source = mirrors[facing];
		const original = source && images.get(candidate.cells[source]?.[cell] ?? '');
		return original ? flipH(original) : null;
	});
	const hardFailure = !!candidate && moveCandidateHasStructuralFailure(candidate);
	const blocked = $derived(moveReviewBlocked(projectId));
	const skeletonOffer = $derived.by(() => {
		const record = store.exportRecord;
		if (
			!candidate ||
			record?.id !== projectId ||
			moveCandidateInput(record, id) !== candidate.input
		)
			return;
		const offer = skeletonMoveReview(record, candidate.spec, undefined, [], candidate);
		if (offer && tierDecision(app.balance, { required: offer.tier }).kind !== 'required')
			return offer;
	});
	const changed = $derived(
		!!acceptedInput &&
			(!store.exportRecord ||
				store.exportRecord.id !== projectId ||
				moveCandidateInput(store.exportRecord, id) !== acceptedInput)
	);
	const equipment = $derived.by((): ItemGenerationRow[] => {
		if (!acceptedInput || !project || !candidate || changed) return [];
		const pending = pendingClipItems(projectId, id);
		return project.manifest.items
			.filter((item) => item.id !== project.manifest.rig.baseItem)
			.map((item) => {
				if (pending.has(item.id))
					return { item, offer: null, note: t('itemGeneration.inProgress') };
				const fits = clipFitOffers(project.manifest, item.id, id, {
					seed: candidate.spec.seed,
					dirs: candidate.dirs,
					reviewedMoveItems: true,
					redo: setupRedoMoves(record),
					record,
					images: project.images
				});
				return { item, fits, offer: fits[overrides[item.id] ?? choice] };
			});
	});
	// Every equipment offer here is for this move, so its views kept without poses are named once.
	const unposedNotes = $derived.by(() => {
		const offered = equipment.find(({ offer }) => offer?.unposed.length)?.offer?.unposed;
		if (offered || !project) return offered ?? [];
		// No offer at all when every view of this move was kept without poses: name them anyway.
		const redo = setupRedoMoves(store.exportRecord);
		const entry = equipment
			.flatMap(({ item }) =>
				unposedItemMoves(project.manifest, item.id, currentItemDrawing(), redo)
			)
			.find((unposed) => unposed.move === id);
		return entry ? [entry.note] : [];
	});
	const { chosen, gens: total, specs, reviewsInTurn } = $derived(pickedOffers(equipment, selected));
	const access = $derived(itemOfferAccess(manifest, specs, record));

	onMount(() => {
		if (!candidate) return;
		let current = true;
		void readMoveCandidateImages(candidate)
			.then((result) => {
				if (current) images = result;
			})
			.catch((cause) => {
				if (current) error = cause;
			});
		return () => {
			current = false;
		};
	});
	$effect(() => {
		if (!playing || itemsStep || !images || playlist.length < 2) return;
		const next = (frame + 1) % playlist.length;
		const timer = setTimeout(() => (frame = next), playlist[frame].ms);
		return () => clearTimeout(timer);
	});

	function step(delta: number) {
		playing = false;
		frame = (frame + delta + playlist.length) % playlist.length;
	}
	function regenerate(skeletonRetry?: typeof skeletonOffer) {
		if (!candidate || blocked) return;
		const { spec } = candidate;
		const retry = skeletonRetry?.review;
		const animation = retry?.animation;
		const preset =
			!retry && builtInMotion(spec)
				? savedMoveAction(
						rigMoveActions(manifest?.rig ?? {}, spec.animation?.skeletonPreset?.body),
						candidate.animation
					)
				: undefined;
		const saved = manifest?.rig.animations.find((move) => move.id === id);
		const picked = (reference: ImageReference, kind: 'startFrame' | 'endFrame') => ({
			...reference,
			name: t(kind === 'startFrame' ? 'moveSheet.startFrame' : 'moveSheet.endFrame'),
			previewBox: `0 0 ${reference.width} ${reference.height}`
		});
		formDrafts.move = {
			projectId,
			redraw: spec.replace ? id : '',
			picker: preset?.id ?? 'custom',
			modelChoice: moveAnimationModel(retry ?? spec),
			regeneration: { id, seed: spec.seed, activityScope: spec.activityScope },
			skeletonRetry,
			action: spec.replace ? id : (spec.action ?? ''),
			replace: !!spec.replace,
			text:
				skeletonRetry?.review.text ??
				spec.text ??
				moveTemplatePrompt(spec.action ?? id, !!(animation?.loop ?? spec.animation?.loop)),
			dirs: candidate.dirs,
			source:
				spec.startFrom && !spec.startFrom.replacement
					? { clip: spec.startFrom.clip, cell: spec.startFrom.cell }
					: skeletonRetry && !spec.startFrom && spec.replace
						? { clip: DEFAULT_MOVE }
						: undefined,
			startFromMove: spec.startFrom?.replacement && !spec.replace ? spec.startFrom.clip : undefined,
			animation: animation ??
				spec.animation ?? {
					model: moveAnimationModel(spec),
					frameCount: manifest ? moveFrames(manifest, spec) : undefined
				},
			loop: movePlaybackChanged(candidate.basePlayback, saved)
				? (saved?.moveLoop ?? saved?.loop)
				: (animation?.loop ?? spec.animation?.loop),
			frameReferences: Object.fromEntries(
				Object.entries(spec.animation?.references ?? {}).map(([dir, { start, end }]) => [
					dir,
					{ start: start && picked(start, 'startFrame'), end: end && picked(end, 'endFrame') }
				])
			)
		};
		openNewMove(spec.replace ? id : '');
	}
	async function decide(accept: boolean) {
		if (busy || blocked || !candidate || !project || (accept && (!images || hardFailure))) return;
		busy = true;
		error = undefined;
		try {
			const input = await saveReviewedMove(projectId, candidate, accept);
			const current = () =>
				doc.id === projectId && ui.sheet === 'moveReview' && ui.moveReview === id;
			if (!current()) return;
			if (!accept) {
				await refreshMoveReviews(projectId);
				if (current()) ui.sheet = null;
				return;
			}
			await openProject(projectId, { quiet: true });
			if (!current()) return;
			ui.anim = id;
			ui.frame = 0;
			acceptedInput = input;
			if (
				changed ||
				equipment.some(
					({ fits }) =>
						fits && Object.values(fits).some((offer) => offer?.specs.length || offer?.error)
				) ||
				unposedNotes.length
			)
				itemsStep = true;
			else ui.sheet = null;
		} catch (cause) {
			error = cause;
		} finally {
			busy = false;
		}
		if (itemsStep) {
			await tick();
			itemList?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
		}
	}
	function animate() {
		if (!candidate || busy || ui.waitingForTab || !specs.length || access.error) return;
		const approved = $state.snapshot(specs);
		const items = chosen.map(({ item }) => item.id);
		const approvedChoice = choice;
		const approvedOverrides = $state.snapshot(overrides);
		const tier = access.minimumTier;
		const proceed = async () => {
			if (doc.id !== projectId || busy) return;
			const { rec, project } = await loadProject(projectId);
			if (doc.id !== projectId || busy) return;
			const pending = pendingClipItems(projectId, id);
			const options = {
				seed: candidate.spec.seed,
				dirs: candidate.dirs,
				reviewedMoveItems: true,
				redo: setupRedoMoves(rec),
				record: rec,
				images: project.images
			};
			const rows = project.manifest.items
				.filter((item) => items.includes(item.id) && !pending.has(item.id))
				.map((item) => {
					const fits = clipFitOffers(project.manifest, item.id, id, options);
					return { item, offer: fits[approvedOverrides[item.id] ?? approvedChoice] };
				});
			const fresh = pickedOffers(rows, items);
			const freshAccess = itemOfferAccess(project.manifest, fresh.specs, rec);
			if (
				moveCandidateInput(rec, id) !== acceptedInput ||
				stableStringify(fresh.specs) !== stableStringify(approved) ||
				freshAccess.minimumTier !== tier ||
				freshAccess.error
			) {
				await openProject(projectId, { quiet: true });
				if (doc.id !== projectId || busy) return;
				formDrafts.itemGeneration = {
					projectId,
					clipId: id,
					selected: items,
					choice: approvedChoice,
					overrides: approvedOverrides
				};
				ui.returnTo = null;
				openItemGeneration(id, items);
				return;
			}
			busy = true;
			ui.sheet = 'move';
			await queueMoves(projectId, approved);
		};
		withKey(
			() => void proceed().catch((error) => toast(errorMessage(error), { tone: 'warning', error })),
			tier,
			generationPurchase(`${formatList(chosen.map(({ item }) => item.name))} · ${name}`, total)
		);
	}
</script>

{#snippet foot()}
	<div class="checkpoint-footer">
		{#if itemsStep}
			<ItemGenerationFooter
				count={chosen.length}
				name={chosen.length === 1 ? chosen[0].item.name : undefined}
				gens={total}
				disabled={busy || ui.waitingForTab || !specs.length || !!access.error}
				onsubmit={animate}
				note={reviewsInTurn ? t('itemGeneration.reviewsInTurn') : undefined}
				dismiss={{
					label: t('moveSheet.checkpoint.notNow'),
					disabled: busy,
					onclick: () => (ui.sheet = null)
				}}
			/>
		{:else if candidate}
			{#if candidate.spec.replace && !hardFailure}
				<p class="muted small checkpoint-note" id="move-replace-note">
					{t('moveSheet.checkpoint.replaceNote', { move: name })}
				</p>
			{/if}
			<div class="checkpoint-actions">
				<button
					class="bu-action btn checkpoint-discard"
					data-variant="quiet"
					disabled={busy || !!blocked}
					data-trail="moveReview.discard"
					onclick={() => void decide(false)}>{t('moveSheet.checkpoint.discardDraft')}</button
				>
				<button
					class={['bu-action btn', { 'primary checkpoint-primary': hardFailure }]}
					data-variant={hardFailure ? 'primary' : 'outline'}
					disabled={busy || !!blocked}
					data-trail="moveReview.regenerate"
					onclick={() => regenerate()}>{t('moveSheet.checkpoint.regenerate')}</button
				>
				{#if !hardFailure}
					<button
						class="bu-action btn primary checkpoint-primary"
						data-variant="primary"
						disabled={busy || !!blocked || !images}
						aria-describedby={[
							candidate.spec.replace && 'move-replace-note',
							candidate.warnings.length && 'move-quality-notes'
						]
							.filter(Boolean)
							.join(' ') || undefined}
						data-trail="moveReview.keep"
						onclick={() => void decide(true)}
						>{t(
							candidate.spec.replace ? 'moveSheet.checkpoint.replace' : 'moveSheet.checkpoint.save'
						)}</button
					>
				{/if}
			</div>
		{/if}
	</div>
{/snippet}

<Sheet
	title={t(itemsStep ? 'moveSheet.checkpoint.titleItems' : 'moveSheet.checkpoint.review')}
	locked={busy}
	className={itemsStep ? '' : 'move-review'}
	onclose={() => (ui.sheet = null)}
	footer={candidate ? foot : undefined}
>
	{#if error}<ProblemNotice {error} />{/if}
	{#if changed}
		<p class="bu-notice" data-size="compact" data-tone="neutral">
			{t('moveSheet.checkpoint.changed')}
		</p>
	{:else if itemsStep}
		<p class="muted small checkpoint-note">{t('moveSheet.checkpoint.chooseFor', { move: name })}</p>
		<ItemFitPicker
			value={choice}
			rows={quoteRows(equipment, selected)}
			running={Object.keys(overrides).length
				? [...new Set(chosen.flatMap(({ offer }) => offer?.methods ?? []))]
				: undefined}
			disabled={busy || !!ui.waitingForTab}
			onpick={(value) => {
				picked = value;
				overrides = {};
			}}
		/>
		{#if project}<ItemGenerationList
				{project}
				rows={equipment}
				{choice}
				{overrides}
				onpick={(id, value) => (overrides[id] = value)}
				bind:selected
				bind:list={itemList}
				disabled={busy || !!ui.waitingForTab}
				label={t('moveSheet.checkpoint.titleItems')}
			/>{/if}
		<p class="muted small checkpoint-note">{t('moveSheet.checkpoint.later', { move: name })}</p>
		{#if access.error}<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
				{access.error}
			</p>{/if}
		{#each unposedNotes as note, i (i)}<p class="bu-notice" data-size="compact" data-tone="warning">
				{displayNestedMessage(note)}
			</p>{/each}
		<PoseIssues issues={[...new Set(chosen.flatMap(({ offer }) => offer?.poseIssues ?? []))]} />
	{:else if candidate}
		{#if candidate.warnings.length}
			<div class="bu-notice quality-notice" data-size="compact" data-tone="warning">
				<details class="disclosure" open={hardFailure}>
					<summary id="move-quality-notes"
						><ChevronRight size={14} />{t('moveSheet.checkpoint.findings')}</summary
					>
					<ul>
						{#each candidate.warnings as warning, index (index)}<li>
								{bodyQualityNote(warning, t, displayDirection, () => name)}
							</li>{/each}
					</ul>
				</details>
				{#if skeletonOffer}
					<p>{t('moveSheet.skeleton.hint')}</p>
					<button
						class="bu-action btn"
						data-variant="outline"
						disabled={busy || !!blocked}
						data-trail="moveReview.skeleton"
						onclick={() => regenerate(skeletonOffer)}
					>
						{t('moveSheet.skeleton.title')}
						<span class="cost"
							>{t('moves.estimate', {
								gens: formatNumber(Math.ceil(skeletonOffer.estimate.gens))
							})}</span
						>
					</button>
				{/if}
			</div>
		{/if}
		<div class="checkpoint-preview">
			<div class="checkpoint-motion">
				<div class="checkpoint-stage" aria-busy={!images && !error}>
					{#if currentImage && facing}<span class="checkpoint-cell"
							><Sprite
								img={currentImage}
								k={croppedBacking(280, currentImage, ui.dpr)}
								fitToBox
								checker
								label={t('moves.preview', { move: name }) + ', ' + displayDirection(facing)}
							/></span
						>
					{:else if !error}<span class="muted small">{t('stage.loading')}</span>{/if}
				</div>
				{#if images && playlist.length > 1}
					<div class="checkpoint-group" role="group" aria-label={t('stage.previewControls')}>
						<button
							class="bu-action btn icon plain"
							data-variant="quiet"
							aria-label={t(playing ? 'common.pause' : 'common.play')}
							title={t(playing ? 'common.pause' : 'common.play')}
							data-trail="moveReview.play"
							onclick={() => (playing = !playing)}
							>{#if playing}<Pause size={16} />{:else}<Play size={16} />{/if}</button
						>
						<button
							class="bu-action btn icon plain"
							data-variant="quiet"
							aria-label={t('stage.previousFrame')}
							title={t('stage.previousFrame')}
							data-trail="moveReview.previousFrame"
							onclick={() => step(-1)}><ChevronLeft size={16} /></button
						>
						<span class="small muted checkpoint-frame"
							>{t('stage.framePosition', {
								frame: formatNumber(frame + 1),
								total: formatNumber(playlist.length)
							})}</span
						>
						<button
							class="bu-action btn icon plain"
							data-variant="quiet"
							aria-label={t('stage.nextFrame')}
							title={t('stage.nextFrame')}
							data-trail="moveReview.nextFrame"
							onclick={() => step(1)}><ChevronRight size={16} /></button
						>
					</div>
				{/if}
			</div>
			{#if directions.length}
				<DirectionCompass
					label={t('common.directions')}
					available={directions.map(({ id }) => id)}
					selected={facing ? [facing] : []}
					{mirrors}
					compact
					preview
					ontoggle={(option) => (direction = option)}
				/>
			{/if}
		</div>
		{#if reviewPrompt}<PromptLine text={reviewPrompt} />{/if}
		{#if !candidate.spec.replace && !hardFailure}
			<p class="checkpoint-note muted small">
				{t('moveSheet.checkpoint.reviewNote', { move: name })}
			</p>
		{/if}
		{#if hardFailure}<p class="bu-notice" data-size="compact" data-tone="warning">
				{t('moveSheet.checkpoint.hardFailure')}
			</p>{/if}
		{#if blocked && !busy}<p
				class="bu-notice"
				data-size="compact"
				data-tone="neutral"
				role="status"
			>
				{blocked === 'state.manageMovesInOtherTab' ? ownerGuidance(t(blocked)) : t(blocked)}
			</p>
			{#if blocked === 'state.manageMovesInOtherTab'}<TabHandoff />{/if}
		{/if}
	{:else}
		<p class="bu-notice" data-size="compact" data-tone="neutral">
			{t('moveSheet.checkpoint.changed')}
		</p>
	{/if}
</Sheet>

<style>
	/* Notes, the Skeleton V3 hint and its button stack so the narrow review keeps them readable. */
	.quality-notice {
		display: grid;
		justify-items: start;
		gap: 8px;
	}
	.quality-notice p {
		margin: 0;
	}
	/* The stage is exactly the square stored cell, so the review has no letterbox bars. */
	:global(dialog.sheet.center.move-review) {
		width: min(480px, calc(100vw - 32px));
	}
	.checkpoint-stage {
		display: grid;
		place-items: center;
		justify-self: center;
		inline-size: 240px;
		aspect-ratio: 1;
		overflow: hidden;
		background: var(--stage);
		border: 1px solid var(--bu-line);
		border-radius: var(--r-ctl);
	}
	.checkpoint-cell {
		display: grid;
		inline-size: 100%;
		block-size: 100%;
	}
	.checkpoint-preview {
		display: grid;
		grid-template-columns: auto auto;
		justify-content: center;
		align-items: center;
		gap: 16px;
	}
	.checkpoint-group {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 2px;
		margin-top: 4px;
	}
	.checkpoint-group button {
		min-width: 44px;
		min-height: 44px;
		padding-inline: 6px;
	}
	.checkpoint-frame {
		font-variant-numeric: tabular-nums;
	}
	.checkpoint-note {
		margin-block: 10px;
	}
	.checkpoint-footer {
		display: grid;
		gap: 8px;
		width: 100%;
	}
	.checkpoint-footer .checkpoint-note {
		margin: 0;
	}
	.checkpoint-actions {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		flex-wrap: wrap;
		gap: 6px;
		width: 100%;
	}
	.checkpoint-discard {
		margin-inline-end: auto;
	}
	.checkpoint-actions button {
		min-block-size: 44px;
		max-inline-size: 100%;
		white-space: normal;
		overflow-wrap: anywhere;
	}
	:global(dialog.sheet.bottom) .checkpoint-actions .btn.checkpoint-primary {
		width: auto;
	}
	@media (max-width: 599px) and (orientation: portrait) {
		.checkpoint-preview {
			grid-template-columns: minmax(0, 1fr);
			justify-items: center;
			gap: 8px;
		}
		.checkpoint-motion {
			width: 100%;
		}
		.checkpoint-stage {
			inline-size: min(100%, 280px, 36dvh);
		}
	}
	@media (orientation: landscape) and (max-height: 499px) {
		.checkpoint-stage {
			inline-size: 144px;
		}
	}
	@media (max-width: 680px) and (orientation: landscape) and (max-height: 499px) {
		.checkpoint-preview {
			column-gap: 8px;
			row-gap: 4px;
		}
		.checkpoint-motion {
			display: contents;
		}
		.checkpoint-group {
			grid-column: 1 / -1;
			grid-row: 2;
			margin-top: 0;
		}
		.checkpoint-actions button {
			padding-inline: 8px;
		}
	}
	@media (max-width: 365px) {
		.checkpoint-actions .checkpoint-primary {
			flex-basis: 100%;
		}
	}
</style>
