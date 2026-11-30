<script lang="ts">
	import { appearanceReviewHold } from './appearanceSource.ts';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { openerLabel } from './openerLabel.ts';
	import { LocalizedError, errorMessage, message, type Message } from '../lib/message.ts';
	import { t } from 'svelte-whisper';
	import ReportButton from './ReportButton.svelte';
	import { displayError } from '../lib/i18n.ts';
	import Sheet from './Sheet.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import DirectionCompass from './DirectionCompass.svelte';
	import Sprite from './Sprite.svelte';
	import MirrorViews from '@lucide/svelte/icons/triangles-centerline-dashed-vertical';
	import { composeCell } from '../lib/compose/compose.ts';
	import { decodePng, pngSize, type Img } from '../lib/image/png.ts';
	import { flipH } from '../lib/rig/mirror.ts';
	import { addStandingDirection } from '../lib/rig/addDirection.ts';
	import { extendGameFacings } from '../lib/rig/gameFacings.ts';
	import {
		activeDirectionIds,
		configureDirections,
		directionArtwork,
		directionProblemError,
		editDirectionChoice,
		itemsLosingArtwork,
		movesWithoutArtwork
	} from '../lib/rig/directions.ts';
	import {
		displayDirectionList,
		displayDirectionProblem,
		formatList
	} from './displayDirectionProblem.ts';
	import { displayDirection, displayDirectionShort } from './displayDirection.ts';
	import {
		DEFAULT_MOVE,
		DIRECTIONS,
		type DirectionName,
		type RigDirection,
		type Sha256
	} from '../lib/rig/rig.ts';
	import { displayMove } from './displayMove.ts';
	import { COMPASS } from './characterConfig.ts';
	import * as db from '../lib/store/db.ts';
	import { loadProject, pngBlobs } from '../lib/store/project.ts';
	import { downloadCharacterZip } from './download.svelte.ts';
	import {
		blockedByWork,
		directionEditsBlocked,
		flushSave,
		openPendingWork,
		notifyLibraryChanged,
		prepareArtworkStep,
		recordArtworkStep,
		refreshCharacterDirections,
		splitBeforeEdit,
		store,
		toast,
		ui
	} from './state.svelte.ts';
	import { Download, TriangleAlert } from './icons.ts';

	let { id }: { id: string } = $props();
	let loaded = $state.raw<Awaited<ReturnType<typeof loadProject>>>();
	const record = $derived(loaded?.rec);
	let added = $state.raw<Awaited<ReturnType<typeof addStandingDirection>> | undefined>();
	const draftRecord = $derived(added?.record ?? record);
	const project = $derived(
		loaded && draftRecord
			? {
					...loaded.project,
					manifest: draftRecord.manifest,
					images: added
						? new Map([...loaded.project.images, ...added.newImages])
						: loaded.project.images
				}
			: undefined
	);
	const original = $derived(draftRecord?.manifest.rig.directions ?? []);
	const originallyActive = $derived(record ? activeDirectionIds(record.manifest) : []);
	let selection = $state.raw<DirectionName[] | undefined>();
	let mirrorChoices = $state.raw<RigDirection[] | undefined>();
	let upload = $state<HTMLInputElement>();
	let uploadDirection: DirectionName | undefined;
	let confirm = $state(false);
	let busy = $state(false);
	let error = $state<string | Message>('');
	const authored = $derived(mirrorChoices ?? original);
	const selected = $derived(selection ?? originallyActive);
	const retained = $derived(authored.filter(({ id }) => selected.includes(id)));
	const replaced = $derived(
		original.flatMap(({ id, mirrorOf }) =>
			!mirrorOf && authored.some((view) => view.id === id && view.mirrorOf) ? [id] : []
		)
	);
	const unlinked = $derived(
		authored
			.filter(
				({ id, mirrorOf }) => !mirrorOf && original.some((view) => view.id === id && view.mirrorOf)
			)
			.map(({ id }) => id)
	);
	const mirrorChanged = $derived(
		authored.length !== original.length ||
			authored.some(
				({ id, mirrorOf }) => !original.some((view) => view.id === id && view.mirrorOf === mirrorOf)
			)
	);
	const changed = $derived(
		!!added ||
			mirrorChanged ||
			selected.length !== originallyActive.length ||
			selected.some((id) => !originallyActive.includes(id))
	);
	const blocked = $derived(directionEditsBlocked(id));
	const problem = $derived.by(() => {
		if (!draftRecord || !changed) return;
		const { manifest } = draftRecord;
		if (!retained.length || mirrorChanged) {
			const failure = directionProblemError(manifest, retained.length ? authored : []);
			if (failure) return failure;
		}
		if (movesWithoutArtwork(manifest, retained).some(({ id }) => id === DEFAULT_MOVE))
			return new LocalizedError(
				'Keep a direction with standing artwork.',
				'directionsSheet.keepStanding'
			);
	});
	const lostArtwork = $derived(
		project && changed && !problem ? itemsLosingArtwork(project, retained) : []
	);
	const inactiveMoves = $derived(
		project && changed && !problem
			? movesWithoutArtwork(project.manifest, retained).map(({ id }) => id)
			: []
	);
	const previews = $derived.by(() => {
		if (!project) return [];
		const move =
			project.manifest.rig.animations.find(({ id }) => id === DEFAULT_MOVE) ??
			project.manifest.rig.animations[0];
		if (!move) return [];
		return COMPASS.flatMap((id, position) => {
			if (!id) return [];
			const picked = retained.find((view) => view.id === id);
			const view = picked ?? authored.find((view) => view.id === id);
			if (!view) return [];
			const artwork = directionArtwork(original, view);
			const image = composeCell(project, {}, move.id, artwork.id, move.frames[0]?.cell ?? 0);
			return [
				{
					...view,
					column: position % 3,
					removed: !picked,
					image: artwork.flip ? flipH(image) : image
				}
			];
		});
	});
	function previewOrder(views: typeof previews) {
		// With one view per column, read left to right even when the buttons span multiple rows.
		return new Set(views.map(({ column }) => column)).size === views.length
			? views.toSorted((a, b) => a.column - b.column)
			: views;
	}
	const losesCardinal = $derived(
		originallyActive.filter((dir) => !dir.includes('-')).length === 4 &&
			selected.filter((dir) => !dir.includes('-')).length < 4
	);
	$effect(() => {
		const projectId = id;
		const controller = new AbortController();
		void (async () => {
			try {
				await flushSave();
				await splitBeforeEdit(projectId);
				const saved = await loadProject(projectId, controller.signal);
				if (saved.rec.origin !== 'studio')
					throw new LocalizedError(
						'This saved character is no longer available.',
						'directionsSheet.characterUnavailable'
					);
				if (!controller.signal.aborted) loaded = saved;
			} catch (failure) {
				if (!controller.signal.aborted) error = errorMessage(failure);
			}
		})();
		return () => controller.abort();
	});

	function toggle(direction: DirectionName) {
		error = '';
		if (authored.some(({ id }) => id === direction)) {
			selection = selected.includes(direction)
				? selected.filter((dir) => dir !== direction)
				: [...selected, direction];
		} else if (draftRecord?.manifest.rig.rest?.[direction]?.image) {
			void stageStanding(direction);
		} else {
			uploadDirection = direction;
			upload?.click();
		}
	}
	function toggleMirror(direction: DirectionName) {
		error = '';
		mirrorChoices = editDirectionChoice(original, authored, direction, 'mirror');
		if (!selected.includes(direction)) selection = [...selected, direction];
	}
	async function stageStanding(direction: DirectionName, file?: File) {
		if (!draftRecord || !project || busy) return;
		busy = true;
		error = '';
		try {
			let image: Img | undefined;
			if (file) {
				const bytes = new Uint8Array(await file.arrayBuffer());
				const size = pngSize(bytes);
				const { w, h } = draftRecord.manifest.rig.cell;
				if (size?.w !== w || size.h !== h)
					throw new LocalizedError(`Choose a ${w} × ${h} PNG.`, 'directionsSheet.standingPngSize', {
						w,
						h
					});
				image = await decodePng(bytes);
			}
			const next = await addStandingDirection(draftRecord, direction, project.images, image);
			added = {
				record: next.record,
				newImages: new Map([...(added?.newImages ?? []), ...next.newImages])
			};
			if (mirrorChoices) mirrorChoices = [...mirrorChoices, { id: direction }];
			selection = [...selected, direction];
		} catch (failure) {
			error = errorMessage(failure);
		} finally {
			busy = false;
		}
	}
	async function save() {
		if (!record || !draftRecord || !project || !changed || problem || blocked || busy) return;
		busy = true;
		error = '';
		let step: Awaited<ReturnType<typeof prepareArtworkStep>>;
		try {
			if (Object.keys(record.appearanceEdits ?? {}).length) throw appearanceReviewHold();
			const { record: next, newImages } = mirrorChanged
				? await configureDirections(draftRecord, authored, project.images)
				: { record: structuredClone(draftRecord), newImages: new Map<Sha256, Img>() };
			for (const [hash, image] of added?.newImages ?? []) newImages.set(hash, image);
			const savedIds = next.manifest.rig.directions.map(({ id }) => id);
			if (selected.length === savedIds.length) delete next.manifest.activeDirections;
			else next.manifest.activeDirections = savedIds.filter((id) => selected.includes(id));
			if (next.manifest.gameFacings) {
				const facings = extendGameFacings(savedIds, next.manifest.gameFacings);
				if (facings) next.manifest.gameFacings = facings;
				else delete next.manifest.gameFacings;
			}
			const blobs = await pngBlobs(newImages);
			const reason = directionEditsBlocked(id);
			if (reason) throw reason;
			next.savedAt = new Date().toISOString();
			step = await prepareArtworkStep(
				{
					projectId: id,
					label: message('history.changeDirections'),
					before: record,
					after: next,
					action: 'change directions for'
				},
				blobs
			);
			await db.saveIdleCharacter(record, next, blobs, 'change directions for');
			notifyLibraryChanged(id);
			recordArtworkStep(id, step);
		} catch (failure) {
			error = errorMessage(failure);
			busy = false;
			return;
		}
		try {
			// Without a step, the notice that it was saved but cannot be undone stays unless a reload is needed.
			if (await refreshCharacterDirections(id)) {
				if (step) toast(message('directionsSheet.saved'));
			} else
				toast(message('directionsSheet.directionsWereSavedReloadToRefreshThe'), {
					tone: 'warning'
				});
		} catch (failure) {
			toast(
				message('directionsSheet.directionsWereSavedReloadToRefreshThe2', {
					reason: errorMessage(failure)
				}),
				{ tone: 'warning', error: failure }
			);
		} finally {
			ui.sheet = null;
		}
	}
</script>

<Sheet
	title={t('common.directions')}
	locked={busy}
	dirty={changed}
	backDiscards
	back={ui.returnTo === 'details' ? () => (ui.sheet = 'details') : undefined}
	backTo={ui.returnTo === 'details'
		? store.projects.find((p) => p.id === ui.details)?.name
		: undefined}
	onclose={() => (ui.sheet = null)}
>
	{#if record}
		<p class="muted">
			{t('directionsSheet.chooseActiveViews', { name: record.manifest.name })}
		</p>
		{@render preview(false)}
		<DirectionCompass
			label={t('directionsSheet.labelDirectionsToKeep')}
			available={DIRECTIONS}
			{selected}
			mirrors={Object.fromEntries(authored.map(({ id, mirrorOf }) => [id, mirrorOf]))}
			mirrorSources={authored.map(({ id }) => id)}
			mirrorTargets={DIRECTIONS}
			disabled={busy}
			ontoggle={toggle}
			onmirror={toggleMirror}
		/>
		{#if authored.length < DIRECTIONS.length}
			<p class="muted small">{t('directionsSheet.addViewHint')}</p>
		{/if}
		<input
			bind:this={upload}
			type="file"
			accept="image/png,.png"
			aria-label={t('directionsSheet.standingPng')}
			hidden
			onchange={(event) => {
				const input = event.currentTarget;
				const file = input.files?.[0];
				input.value = '';
				if (file && uploadDirection) void stageStanding(uploadDirection, file);
				uploadDirection = undefined;
			}}
		/>
		{#if problem || blocked}<p
				class="bu-notice"
				data-size="compact"
				data-tone="warning"
				role="status"
			>
				{problem ? displayDirectionProblem(problem.translation) : displayError(blocked)}
			</p>{/if}
		{#if !problem && blockedByWork(blocked)}{@render viewPending()}{/if}
		{#if lostArtwork.length}{@render artworkWarning()}{/if}
		{#if inactiveMoves.length}<p
				class="bu-notice"
				data-size="compact"
				data-tone="warning"
				role="status"
			>
				{t('directionsSheet.inactiveClips', {
					clips: formatList(inactiveMoves.map((clip) => displayMove(clip)))
				})}
			</p>{/if}
		{#if losesCardinal}<p class="muted small">
				{t('directionsSheet.rPGMakerExportNeedsAllFourCardinal')}
			</p>{/if}
		{#if error && !confirm}<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
				{displayDirectionProblem(error)}<ReportButton {error} />
			</p>{/if}
	{:else if error}<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
			{displayDirectionProblem(error)}<ReportButton {error} />
		</p>
	{:else}<p class="muted" role="status">{t('directionsSheet.loadingDirections')}</p>{/if}
	{#snippet footer()}
		{#if record}
			<button
				class="bu-action btn plain"
				data-variant="quiet"
				disabled={busy}
				data-trail="directions.downloadBackup"
				onclick={() => void downloadCharacterZip(id)}
				><Download size={16} />{t('directionsSheet.downloadBackup')}</button
			>
		{/if}
		<button
			class="bu-action btn primary"
			data-variant="primary"
			disabled={!changed || !!problem || !!blocked || busy}
			data-trail="directions.save"
			onclick={() => {
				error = '';
				if (mirrorChanged) confirm = true;
				else void save();
			}}
			>{#if mirrorChanged}{openerLabel(t('directionsSheet.reviewChanges'))}<SurfaceChevron
				/>{:else}{t('common.save')}{/if}</button
		>
	{/snippet}
</Sheet>

{#snippet preview(after: boolean)}
	<ul class="direction-preview" role="list" aria-label={t('directionsSheet.previewLabel')}>
		{#each previewOrder(after ? previews.filter(({ removed }) => !removed) : previews) as view (view.id)}
			{@const direction = displayDirection(view.id)}
			<li data-removed={view.removed || undefined}>
				<Sprite
					img={view.image}
					k={2}
					limit={72}
					label={view.removed
						? t('directionsSheet.previewRemoved', { direction })
						: view.mirrorOf
							? t('directionCompass.mirroredDirection', {
									name: direction,
									source: displayDirection(view.mirrorOf)
								})
							: direction}
				/>
				<span aria-hidden="true">
					{displayDirectionShort(view.id)}
					{#if view.mirrorOf && !view.removed}<MirrorViews size={13} />{/if}
				</span>
			</li>
		{/each}
	</ul>
{/snippet}

{#snippet artworkWarning()}
	<p class="bu-notice artwork-warning" data-size="compact" data-tone="warning" role="status">
		<TriangleAlert size={16} aria-hidden="true" />
		<span
			>{t('directionsSheet.itemsWithoutArtwork', {
				items: formatList(lostArtwork.map(({ name }) => name))
			})}</span
		>
	</p>
{/snippet}

{#snippet viewPending()}
	<button
		class="bu-btn"
		data-trail="directions.viewPendingWork"
		onclick={() => {
			confirm = false;
			void openPendingWork({
				projectId: id,
				flows: !!blocked && blocked.translation.key !== 'directionsSheet.resolveDrafts'
			});
		}}>{openerLabel(t('deleteSheet.viewPendingWork'))}<SurfaceChevron /></button
	>
{/snippet}
{#if confirm}
	<ConfirmDialog
		title={t('directionsSheet.changeTitle')}
		action={t('common.save')}
		busyAction={t('directionsSheet.saving')}
		{busy}
		problem={error ? displayDirectionProblem(error) : displayError(blocked)}
		problemAction={!error && blockedByWork(blocked) ? viewPending : undefined}
		blocked={!!blocked}
		oncancel={() => (confirm = false)}
		onconfirm={() => void save()}
	>
		{@render preview(true)}
		{#if replaced.length}<p>
				{t('directionsSheet.confirmReplace', { directions: displayDirectionList(replaced) })}
			</p>{/if}
		{#if unlinked.length}<p>
				{t('directionsSheet.confirmUnlink', { directions: displayDirectionList(unlinked) })}
			</p>{/if}
		{#if lostArtwork.length}{@render artworkWarning()}{/if}
		{#if losesCardinal}<p>{t('directionsSheet.rPGMakerExportNeedsAllFourCardinal')}</p>{/if}
	</ConfirmDialog>
{/if}

<style>
	.direction-preview {
		display: flex;
		flex-shrink: 0;
		justify-content: safe center;
		gap: 8px;
		margin: 0 0 12px;
		padding: 8px;
		list-style: none;
		overflow-x: auto;
		background: var(--stage);
		border-radius: var(--r-card);
	}
	.direction-preview li {
		display: grid;
		grid-template-rows: 72px auto;
		place-items: center;
		gap: 4px;
		flex: 0 0 72px;
		font-size: var(--fs-sm);
	}
	.direction-preview li > span {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.direction-preview [data-removed] {
		opacity: 0.55;
		text-decoration: line-through;
	}
	.artwork-warning {
		text-align: start;
	}
	.direction-preview ~ p + p {
		margin-top: 8px;
	}
</style>
