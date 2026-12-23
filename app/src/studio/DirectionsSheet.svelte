<script lang="ts">
	import TabHandoff from './TabHandoff.svelte';
	import { displayTabError, displayTabMessage, queueTabBlock } from './tabGuidance.svelte.ts';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { openerLabel } from './openerLabel.ts';
	import { LocalizedError, errorMessage, type Message } from '../lib/message.ts';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import ReportButton from './ReportButton.svelte';
	import Sheet from './Sheet.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import DirectionCompass from './DirectionCompass.svelte';
	import Sprite from './Sprite.svelte';
	import MirrorViews from '@lucide/svelte/icons/triangles-centerline-dashed-vertical';
	import { composeCell } from '../lib/compose/compose.ts';
	import { flipH } from '../lib/rig/mirror.ts';
	import {
		availableDirectionViews,
		directionArtwork,
		directionProblemError,
		editDirectionChoice,
		itemsLosingArtwork
	} from '../lib/rig/directions.ts';
	import {
		directionFitOffers,
		removesOnly,
		saveDirections,
		type DirectionFitOffer
	} from './directionsSave.ts';
	import {
		displayDirectionList,
		displayDirectionProblem,
		formatList
	} from './displayDirectionProblem.ts';
	import { displayDirection, displayDirectionShort } from './displayDirection.ts';
	import { DEFAULT_MOVE, type DirectionName, type RigDirection } from '../lib/rig/rig.ts';
	import { COMPASS } from './characterConfig.ts';
	import { loadProject } from '../lib/store/project.ts';
	import { downloadCharacterZip, downloadDirectionVersion } from './download.svelte.ts';
	import { displayDate } from '../lib/i18n.ts';
	import {
		blockedByWork,
		directionEditsBlocked,
		flushSave,
		openPendingWork,
		splitBeforeEdit,
		store,
		ui
	} from './state.svelte.ts';
	import { ChevronRight, Download, TriangleAlert } from './icons.ts';

	let { id }: { id: string } = $props();
	let loaded = $state.raw<Awaited<ReturnType<typeof loadProject>>>();
	const record = $derived(loaded?.rec);
	const original = $derived(record?.manifest.rig.directions ?? []);
	const originalIds = $derived(original.map(({ id }) => id));
	let choices = $state.raw<RigDirection[] | null>(null);
	let confirm = $state(false);
	let busy = $state(false);
	let error = $state<string | Message>('');
	type Offer = DirectionFitOffer & { image: ReturnType<typeof composeCell> };
	let offers = $state.raw<Offer[]>([]);
	let chosenFits = $state<Record<string, string>>({});
	const retained = $derived(choices ?? original);
	const selected = $derived(retained.map(({ id }) => id));
	const excluded = $derived(originalIds.filter((id) => !selected.includes(id)));
	const replaced = $derived(
		original.flatMap(({ id, mirrorOf }) =>
			!mirrorOf && retained.some((view) => view.id === id && view.mirrorOf) ? [id] : []
		)
	);
	const unlinked = $derived(
		retained
			.filter(
				({ id, mirrorOf }) => !mirrorOf && original.some((view) => view.id === id && view.mirrorOf)
			)
			.map(({ id }) => id)
	);
	const changed = $derived(
		retained.length !== original.length ||
			retained.some(
				({ id, mirrorOf }) => !original.some((view) => view.id === id && view.mirrorOf === mirrorOf)
			)
	);
	const removalOnly = $derived(!!record && removesOnly(record, retained));
	const blocked = $derived(directionEditsBlocked(id));
	const keepsLooks = $derived(!!Object.keys(record?.itemVariations ?? {}).length);
	const problem = $derived(
		record && changed ? directionProblemError(record.manifest, retained) : undefined
	);
	const lostArtwork = $derived(
		loaded && changed && !problem ? itemsLosingArtwork(loaded.project, retained) : []
	);
	const previews = $derived.by(() => {
		if (!loaded) return [];
		const { project } = loaded;
		const move =
			project.manifest.rig.animations.find(({ id }) => id === DEFAULT_MOVE) ??
			project.manifest.rig.animations[0];
		if (!move) return [];
		return COMPASS.flatMap((id, position) => {
			if (!id) return [];
			const picked = retained.find((view) => view.id === id);
			const view = picked ?? original.find((view) => view.id === id);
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
		originalIds.filter((dir) => !dir.includes('-')).length === 4 &&
			excluded.some((dir) => !dir.includes('-'))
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

	function toggle(direction: DirectionName, control: 'direction' | 'mirror') {
		error = '';
		choices = editDirectionChoice(original, retained, direction, control);
	}
	async function review() {
		if (!loaded || !record || busy) return;
		busy = true;
		error = '';
		chosenFits = {};
		try {
			offers = (await directionFitOffers(loaded, retained)).map((offer) => ({
				...offer,
				image: composeCell(
					offer.preview,
					{ [offer.item.slot]: offer.item.id },
					DEFAULT_MOVE,
					offer.to,
					0
				)
			}));
			confirm = true;
		} catch (failure) {
			error = errorMessage(failure);
		} finally {
			busy = false;
		}
	}
	async function save() {
		if (!loaded || !record || !changed || problem || blocked || busy) return;
		busy = true;
		error = '';
		try {
			await saveDirections(
				id,
				loaded,
				retained,
				offers.filter(({ item, from, to }) => chosenFits[item.id] === `${from}/${to}`)
			);
		} catch (failure) {
			error = errorMessage(failure);
			busy = false;
			return;
		}
		ui.sheet = null;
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
	loading={!record && !error}
>
	{#if record}
		<p class="muted">
			{t('directionsSheet.chooseWhichDirectionsToKeepForName', { name: record.manifest.name })}.
		</p>
		{@render preview(false)}
		<DirectionCompass
			label={t('directionsSheet.labelDirectionsToKeep')}
			available={availableDirectionViews(original)}
			{selected}
			mirrors={Object.fromEntries(retained.map(({ id, mirrorOf }) => [id, mirrorOf]))}
			mirrorSources={originalIds}
			mirrorTargets={availableDirectionViews(original)}
			disabled={busy}
			ontoggle={(dir) => toggle(dir, 'direction')}
			onmirror={(dir) => toggle(dir, 'mirror')}
		/>
		{#if originalIds.some((dir) => dir.includes('east') || dir.includes('west'))}
			<p class="muted small">{t('directionsSheet.mirrorEditHint')}</p>
		{/if}
		{#if lostArtwork.length}{@render artworkWarning()}{/if}
		{#if keepsLooks}<p>{t('directionsSheet.keepsLooks')}</p>{/if}
		{#if record.directionVersions?.length}
			<details class="disclosure">
				<summary><ChevronRight size={14} />{t('directionsSheet.earlierArtwork')}</summary>
				<div class="versions">
					{#each record.directionVersions.toReversed() as previous (previous.savedAt)}
						<button
							class="bu-btn"
							type="button"
							onclick={() => record && void downloadDirectionVersion(record, previous)}
						>
							<Download size={16} aria-hidden="true" />{displayDate(new Date(previous.savedAt), {
								dateStyle: 'medium',
								timeStyle: 'short'
							})}
						</button>
					{/each}
				</div>
			</details>
		{/if}
	{:else if !error}<p class="muted" role="status">{t('directionsSheet.loadingDirections')}</p>{/if}
	{#snippet notice()}
		{#if record && (problem || blocked)}
			<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
				{problem ? displayDirectionProblem(problem.translation) : displayTabError(blocked)}
			</p>
			{#if !problem && queueTabBlock(blocked)}
				<TabHandoff />
			{:else if !problem && blockedByWork(blocked)}{@render viewPending()}{/if}
		{/if}
		{#if error && !confirm}<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
				{displayTabMessage(error, displayDirectionProblem)}<ReportButton {error} />
			</p>{/if}
	{/snippet}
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
			onclick={() => void review()}
			>{openerLabel(
				t(removalOnly ? 'directionsSheet.reviewRemoval' : 'directionsSheet.reviewChanges')
			)}<SurfaceChevron /></button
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

{#snippet handoff()}<TabHandoff />{/snippet}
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
		title={removalOnly
			? t('directionsSheet.removeTitle', {
					count: excluded.length,
					n: formatNumber(excluded.length)
				})
			: t('directionsSheet.changeTitle')}
		action={t(removalOnly ? 'directionsSheet.remove' : 'common.save')}
		busyAction={t(removalOnly ? 'directionsSheet.removing' : 'directionsSheet.saving')}
		{busy}
		problem={error ? displayTabMessage(error, displayDirectionProblem) : displayTabError(blocked)}
		problemAction={queueTabBlock(blocked)
			? handoff
			: !error && blockedByWork(blocked)
				? viewPending
				: undefined}
		blocked={!!blocked}
		backup={id}
		oncancel={() => (confirm = false)}
		onconfirm={() => void save()}
	>
		{@render preview(true)}
		{#if excluded.length}<p>
				{t(removalOnly ? 'directionsSheet.confirmRemoval' : 'directionsSheet.confirmMixedRemoval', {
					directions: displayDirectionList(excluded)
				})}
			</p>{/if}
		{#if replaced.length}<p>
				{t('directionsSheet.confirmReplace', { directions: displayDirectionList(replaced) })}
			</p>{/if}
		{#if unlinked.length}<p>
				{t('directionsSheet.confirmUnlink', { directions: displayDirectionList(unlinked) })}
			</p>{/if}
		{#if lostArtwork.length}{@render artworkWarning()}{/if}
		{#if keepsLooks}<p>{t('directionsSheet.keepsLooks')}</p>{/if}
		{#each lostArtwork.filter( (item) => offers.some((offer) => offer.item.id === item.id) ) as item (item.id)}
			{@const itemOffers = offers.filter((offer) => offer.item.id === item.id)}
			{@const shown = itemOffers.find(({ from, to }) => chosenFits[item.id] === `${from}/${to}`)}
			<label>
				{item.name}
				<select class="bu-select" bind:value={chosenFits[item.id]}>
					<option value="">{t('directionsSheet.skipFit')}</option>
					{#each itemOffers as { from, to } (`${from}/${to}`)}
						<option value={`${from}/${to}`}
							>{t('directionsSheet.fitDirection', {
								from: displayDirection(from),
								to: displayDirection(to)
							})}</option
						>
					{/each}
				</select>
			</label>
			{#if shown}<Sprite img={shown.image} k={2} label={displayDirection(shown.to)} />{/if}
		{/each}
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
	.versions {
		flex-flow: row wrap;
	}
	.artwork-warning {
		text-align: start;
	}
	.direction-preview ~ p + p {
		margin-top: 8px;
	}
</style>
