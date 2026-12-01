<script lang="ts" module>
	type Tool = 'adjustFrame' | 'directions' | 'cost';
	/** Where the window was when one of its tools (or a menu action such as Rename) opened, so coming back returns to the
	 *  same place: the move, every open section and disclosure, and the control that opened it. */
	let resume: {
		id: string;
		anim: string;
		open: Record<'frame' | 'description' | 'cost' | 'about', boolean>;
		disclosures: boolean[];
		from: Tool | 'menu';
	} | null = null;
</script>

<script lang="ts">
	// A character's View and edit window, laid out like an item's: its facings in the chosen move or state (the body alone,
	// any facing opens full size), then Frame & Directions, Cost and About, each tool beside what it changes. Works for the
	// open character and for any other one (loaded by id, the stage unchanged); Open character switches to it.
	import { tick, untrack } from 'svelte';
	import { formatNumber, t } from 'svelte-whisper';
	import ObjectWindow from './ObjectWindow.svelte';
	import WindowSection from './WindowSection.svelte';
	import FacingStrip from './FacingStrip.svelte';
	import ToolRow from './ToolRow.svelte';
	import CharacterMenu from './CharacterMenu.svelte';
	import Lazy from './Lazy.svelte';
	import SpritePreview, { type SpriteView } from './SpritePreview.svelte';
	import GenerationDetails from './GenerationDetails.svelte';
	import ApiPeek from './ApiPeek.svelte';
	import ReportButton from './ReportButton.svelte';
	import { ui, doc, store, openProject, saveDescription, toast } from './state.svelte.ts';
	import { fixtureManifest, openSource } from '../lib/dress/project.ts';
	import { ownItems, ownProvenance, recordedCost } from '../lib/store/generation.ts';
	import { moveDirs } from '../lib/dress/dress.ts';
	import { playbackClips } from '../lib/runtime/timeline.js';
	import { itemPreviewFrames, pixelSize } from './model.ts';
	import { displayCost } from './displayCost.ts';
	import { displayMove } from './displayMove.ts';
	import { characterLooks } from './appearanceDescription.ts';
	import { displayDirection } from './displayDirection.ts';
	import { displayMessage, errorMessage } from '../lib/i18n.ts';
	import { LocalizedError, type Message } from '../lib/message.ts';
	import type { DirectionName, Manifest, Project } from '../lib/store/manifest.ts';
	import type { StoredProject } from '../lib/store/project.ts';
	import { listEquipmentFrameDraftSnapshots } from '../lib/frames/editor-draft.ts';
	import {
		openStandingEditor,
		standingEditorTarget,
		type StandingEditorIntent
	} from '../lib/frames/standing-editor.ts';
	import { sha256 } from '../lib/image/hash.ts';
	import * as db from '../lib/store/db.ts';
	import { Calculator, Compass, Frame, Pencil, PersonStanding } from './icons.ts';
	import {
		firstUnifiedBodyFrame,
		launchUnifiedEditor,
		unifiedFrameLaunchIntent
	} from './unifiedEditorLaunch.svelte.ts';
	import type { UnifiedEditorIntent } from '../lib/frames/unified-projection.ts';
	import { DEFAULT_MOVE } from '../lib/rig/rig.ts';
	import type { Img } from '../lib/image/png.ts';
	import { localDeveloperToolsEnabled } from './developerMode.svelte.ts';
	import { restoreTrigger } from './experience/focus.ts';

	const id = untrack(() => ui.details || doc.id);
	const name = $derived(store.projects.find((p) => p.id === id)?.name ?? t('common.character'));
	// The open character is the live one (it updates as work lands); another loads by id without touching the stage: its
	// saved manifest first, so the sections never wait on (or fail with) its artwork, then the artwork for the preview.
	const live = $derived(id === doc.id && !doc.loading ? store.project : null);
	let saved = $state.raw<Manifest | null>(null),
		loaded = $state.raw<Project | null>(null),
		error = $state<Message | string>(''),
		previewError = $state<Message | string>('');
	// The failures behind them, for Report. They only happen for a character other than the open one, so its report carries
	// no character facts (an empty set) rather than the open character's.
	let errorCause = $state.raw<unknown>(),
		previewCause = $state.raw<unknown>();
	const otherCharacter = { character: {} };
	$effect(() => {
		if (id === doc.id) return;
		const controller = new AbortController();
		manifestOf(id).then(
			(manifest) => (saved = manifest),
			(failure: unknown) => {
				error = errorMessage(failure);
				errorCause = failure;
			}
		);
		openSource(id, controller.signal).then(
			(source) => (loaded = source.project),
			(failure: unknown) => {
				if (controller.signal.aborted) return;
				previewError = errorMessage(failure);
				previewCause = failure;
			}
		);
		return () => controller.abort();
	});
	async function manifestOf(target: string): Promise<Manifest> {
		if (target.startsWith('fixture:')) return fixtureManifest(target);
		const rec = await db.get<StoredProject>('projects', target);
		if (!rec)
			throw new LocalizedError('This character is no longer saved.', 'detailsSheet.notSaved');
		return rec.manifest;
	}
	const project = $derived(live ?? loaded);
	const m = $derived(live?.manifest ?? saved ?? loaded?.manifest);
	const base = $derived(m?.items.find((item) => item.id === m.rig.baseItem));
	const moveRefs = $derived(m?.rig.animations ?? []);
	const clips = $derived(m ? playbackClips(m.rig.animations) : []);
	const resumed = untrack(() => (ui.returnTo === 'details' && resume?.id === id ? resume : null));
	resume = null;
	let scopeAnim = $state(resumed?.anim ?? untrack(() => ui.anim));
	const animId = $derived(
		clips.some((clip) => clip.key === scopeAnim) ? scopeAnim : (clips[0]?.key ?? '')
	);
	const editable = id.startsWith('rig-');
	let selectedStanding = $state<DirectionName>();
	let standingIntent = $state.raw<StandingEditorIntent>();
	let openingStanding = false;
	const loadFrameEditor = () => import('./EquipmentFrameEditor.svelte');
	const standingTargets = $derived.by(() => {
		if (!localDeveloperToolsEnabled() || !editable || !project) return [];
		const rec = store.exportRecord;
		return project.manifest.rig.directions.flatMap(({ id: facing }) => {
			const intent: StandingEditorIntent = { kind: 'standing', projectId: id, facing };
			const target = standingEditorTarget(
				project,
				intent,
				rec?.id === id ? rec.standingRevisions : undefined
			);
			return target ? [{ intent, scope: target.scope }] : [];
		});
	});
	const standingChoice = $derived(
		standingTargets.find(
			({ intent }) => intent.facing === (selectedStanding ?? (id === doc.id ? ui.dir : undefined))
		) ?? standingTargets[0]
	);
	async function editStanding() {
		const choice = standingChoice;
		const trigger = body?.querySelector<HTMLElement>(
			'[data-trail="characterWindow.standingJoints"]'
		);
		if (!choice || !trigger || openingStanding || standingIntent) return;
		const isCurrentChoice = () =>
			trigger.isConnected &&
			standingChoice?.intent.facing === choice.intent.facing &&
			standingChoice.scope.sourceFacing === choice.scope.sourceFacing &&
			standingChoice.scope.itemId === choice.scope.itemId;
		const openScopedStanding = () => {
			if (!isCurrentChoice()) return false;
			standingIntent = choice.intent;
			return true;
		};
		openingStanding = true;
		try {
			const drafts = (await listEquipmentFrameDraftSnapshots(choice.scope)).filter(
				({ hasStanding, cellIndices }) => hasStanding && !cellIndices.length
			);
			let recoverable = false;
			if (drafts.length) {
				const { target } = await openStandingEditor(choice.intent);
				// Match the legacy editor's stamp using the currently stored Standing revision.
				const stamp = 'standing-editor-v1:' + (await sha256(JSON.stringify(target.baseline)));
				recoverable = drafts.some(({ baselineStamp }) => baselineStamp === stamp);
			}
			if (!isCurrentChoice()) return;
			if (recoverable) openScopedStanding();
			else if (standingEditIntent)
				launchUnifiedEditor(standingEditIntent, trigger, undefined, openScopedStanding);
			else openScopedStanding();
		} catch (failure) {
			if (trigger.isConnected) toast(errorMessage(failure), { tone: 'warning', error: failure });
		} finally {
			openingStanding = false;
		}
	}
	async function closeStandingEditor() {
		standingIntent = undefined;
		await tick();
		restoreTrigger(
			body?.querySelector<HTMLElement>('[data-trail="characterWindow.standingJoints"]') ?? null
		);
	}
	const open = $state(
		resumed?.open ?? { frame: false, description: false, cost: false, about: false }
	);
	let description = $state(''),
		initialDescription = $state<string>(),
		descriptionError = $state.raw<Message | string>(''),
		descriptionSaved = $state(false),
		savingDescription = $state(false);
	$effect(() => {
		if (!editable || !open.description) return;
		let current = true;
		void db.get<StoredProject>('projects', id).then(
			(rec) => {
				if (!current || initialDescription !== undefined) return;
				if (!rec) {
					descriptionError = { key: 'detailsSheet.notSaved' };
					return;
				}
				initialDescription = description = characterLooks(rec) ?? '';
			},
			(failure: unknown) => {
				if (current) descriptionError = errorMessage(failure);
			}
		);
		return () => {
			current = false;
		};
	});
	async function saveAppearance() {
		if (savingDescription || initialDescription === undefined) return;
		const text = description.trim();
		savingDescription = true;
		descriptionError = '';
		try {
			await saveDescription(id, text);
			initialDescription = text;
			descriptionSaved = text === description.trim();
		} catch (failure) {
			descriptionError = errorMessage(failure);
		} finally {
			savingDescription = false;
		}
	}
	let body = $state<HTMLElement>();
	// Coming back reopens the disclosures inside the sections and puts the keyboard on the control that left.
	$effect(() => {
		if (!resumed || !body) return;
		body.querySelectorAll('details').forEach((element, index) => {
			if (resumed.disclosures[index]) element.open = true;
		});
		(resumed.from === 'menu'
			? body.closest('dialog')?.querySelector<HTMLElement>('.sheet-head [aria-haspopup="menu"]')
			: body.querySelector<HTMLElement>(`[data-tool="${resumed.from}"] button`)
		)?.focus();
	});
	/** Remembers this window's place before something opens over it whose Back or Cancel returns here. */
	function remember(from: Tool | 'menu') {
		resume = {
			id,
			anim: animId,
			open: { ...open },
			disclosures: [...(body?.querySelectorAll('details') ?? [])].map((element) => element.open),
			from
		};
		ui.returnTo = 'details';
	}

	// ---------- preview: the body alone, every facing of the chosen move or state ----------
	const previews = $derived(
		project && base && animId ? itemPreviewFrames(project, base, animId) : []
	);
	const strip = $derived(previews[0] ?? []);
	/** A facing counts as drawn only when its first frame has a visible pixel: a blank cell says it is missing. */
	const visible = (img: Img | undefined) =>
		!!img?.data.some((value, index) => index % 4 === 3 && value > 0);
	const made = $derived(m && animId ? moveDirs(m, animId) : []);
	const directions = $derived(m?.rig.directions.filter((d) => made.includes(d.id)) ?? []);
	const k = $derived(
		strip.length
			? Math.max(1, Math.floor(Math.min(60 / strip[0].w, 64 / strip[0].h, 6) * ui.dpr))
			: 1
	);
	const tile = $derived(ui.size === 'landscape' ? 40 : 64);
	let viewer = $state<{ anim: string; view: string } | null>(null);
	const viewerViews = $derived.by((): SpriteView[] => {
		if (!viewer || !project || !base || !m) return [];
		const rows = itemPreviewFrames(project, base, viewer.anim);
		const drawn = moveDirs(m, viewer.anim);
		return m.rig.directions
			.filter((direction) => drawn.includes(direction.id))
			.map((direction) => ({
				id: direction.id,
				label: displayDirection(direction.id),
				frames: rows.map((row) => row[m.rig.directions.indexOf(direction)] ?? null)
			}));
	});

	function bodyEditIntent(clip: string, facing: string, occurrence: number) {
		if (!base) return;
		return unifiedFrameLaunchIntent(project, {
			projectId: id,
			itemId: base.id,
			clip,
			facing,
			occurrence,
			tool: 'pencil'
		});
	}
	const frameIntent = $derived.by((): UnifiedEditorIntent | undefined => {
		if (!editable || !project || !localDeveloperToolsEnabled()) return;
		const preferred = id === doc.id ? ui.dir : undefined;
		const selection =
			(preferred ? bodyEditIntent(animId, preferred, 0) : undefined) ??
			directions.map(({ id }) => bodyEditIntent(animId, id, 0)).find(Boolean);
		if (selection || animId !== DEFAULT_MOVE) return selection;
		const first = firstUnifiedBodyFrame(project, project.manifest.rig.directions, preferred);
		if (first) return { ...first, projectId: id, tool: 'pencil' };
	});
	const standingEditIntent = $derived.by((): UnifiedEditorIntent | undefined => {
		if (!standingChoice || !base?.layers.some(({ id }) => id === 'main')) return;
		const facing = standingChoice.scope.sourceFacing;
		return {
			projectId: id,
			itemId: base.id,
			clip: DEFAULT_MOVE,
			facing,
			occurrence: 0,
			layerId: 'main',
			source: { facing, cell: 0 },
			standing: true,
			tool: 'joints'
		};
	});

	// ---------- cost: the character's own calls, then with the items made for it ----------
	const items = $derived(m ? ownItems(m) : []);
	const withItems = $derived(m ? displayCost(recordedCost(ownProvenance(m))) : '');
	const extra = $derived(
		items.length
			? [
					{
						label: t('detailsSheet.withItems'),
						value: t('detailsSheet.itemCost', {
							cost: withItems || t('common.notRecorded'),
							count: items.length,
							n: formatNumber(items.length)
						})
					}
				]
			: []
	);
	/** Opens one of the character's tools; its Back returns here. */
	function tool(sheet: Tool) {
		remember(sheet);
		if (sheet === 'adjustFrame') ui.frameProject = id;
		else if (sheet === 'directions') ui.directionProject = id;
		else ui.costProject = id;
		ui.sheet = sheet;
	}
</script>

<ObjectWindow
	title={name}
	className="character-window"
	kind={t('common.character')}
	menuLabel={t('characterWindow.actions')}
	onclose={() => (ui.sheet = null)}
>
	{#snippet icon()}<PersonStanding size={18} />{/snippet}
	{#snippet scope()}
		{#if clips.length > 1}<label>
				<span class="sr">{t('itemPane.previewMove')}</span>
				<select
					class="bu-input input"
					value={animId}
					onchange={(event) => (scopeAnim = event.currentTarget.value)}
				>
					{#each clips as clip (clip.key)}
						<option value={clip.key}>{displayMove(clip.key, moveRefs)}</option>
					{/each}
				</select>
			</label>{/if}
	{/snippet}
	{#snippet menu(close)}
		<div role="menu" aria-label={t('characterWindow.actions')}>
			<CharacterMenu {id} {close} inWindow leave={() => remember('menu')} />
		</div>
	{/snippet}
	{#snippet footer()}
		{#if id !== doc.id}<button
				class="bu-action btn open-character"
				data-trail="characterWindow.open"
				data-variant="primary"
				onclick={() => {
					ui.sheet = null;
					void openProject(id);
				}}>{t('characterWindow.open')}</button
			>{/if}
	{/snippet}
	{#snippet developer()}
		<ApiPeek copyId={m && !id.startsWith('fixture:') ? id : undefined} />
	{/snippet}

	{#if error}<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
			{displayMessage(error)}<ReportButton
				error={errorCause ?? error}
				message={typeof error === 'object' ? error : undefined}
				facts={otherCharacter}
			/>
		</p>
	{:else if m}
		<div class="character-body" bind:this={body}>
			{#if previewError}<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
					{displayMessage(previewError)}<ReportButton
						error={previewCause ?? previewError}
						message={typeof previewError === 'object' ? previewError : undefined}
						facts={otherCharacter}
					/>
				</p>{/if}
			{#if project}<FacingStrip
					label={t('itemPane.availableDirectionsFor', { name })}
					{directions}
					image={(direction) => strip[m.rig.directions.indexOf(direction)]}
					drawn={(direction) => visible(strip[m.rig.directions.indexOf(direction)])}
					{name}
					{tile}
					{k}
					empty={t('itemPane.previewUnavailable')}
					onopen={(view) => (viewer = { anim: animId, view })}
				/>{:else if !previewError}<p class="faint small" role="status">
					{t('common.loading')}
				</p>{/if}
			<div class="window-sections">
				<WindowSection
					label={t('characterWindow.frameSection')}
					state={{
						text: `${pixelSize(m.rig.cell)} · ${t('export.count.directions', { count: m.rig.directions.length })}`,
						tone: 'neutral'
					}}
					bind:open={open.frame}
				>
					<div class="window-body">
						{#if editable}<div class="tool-list">
								<div class="tool-slot" data-tool="adjustFrame">
									<ToolRow
										{...{
											icon: Frame,
											label: t('characterActions.adjustFrame'),
											detail: t('characterWindow.adjustFrameDetail'),
											aside: '',
											opens: true,
											trail: 'characterWindow.adjustFrame',
											onclick: () => tool('adjustFrame')
										}}
									/>
								</div>
								<div class="tool-slot" data-tool="directions">
									<ToolRow
										{...{
											icon: Compass,
											label: t('characterActions.directions'),
											detail: t('characterWindow.directionsDetail'),
											aside: '',
											opens: true,
											trail: 'characterWindow.directions',
											onclick: () => tool('directions')
										}}
									/>
								</div>
								{#if frameIntent}
									<ToolRow
										icon={Pencil}
										label={t('frameEditor.unified.openBody')}
										detail={`${displayMove(frameIntent.clip, moveRefs)} · ${t(
											'fixFrames.frameLabel',
											{
												dir: displayDirection(frameIntent.facing),
												n: formatNumber(frameIntent.occurrence + 1)
											}
										)}`}
										aside=""
										opens
										trail="characterWindow.unifiedBody"
										onclick={() => frameIntent && launchUnifiedEditor(frameIntent)}
									/>
								{/if}
								{#if standingChoice}
									{#if standingTargets.length > 1}
										<select
											class="bu-input input"
											aria-label={t('common.direction')}
											value={standingChoice.intent.facing}
											onchange={(event) => {
												selectedStanding = standingTargets.find(
													({ intent }) => intent.facing === event.currentTarget.value
												)?.intent.facing;
											}}
										>
											{#each standingTargets as { intent, scope: { sourceFacing: source } } (intent.facing)}
												<option value={intent.facing}>
													{intent.facing === source
														? displayDirection(source)
														: t('directionCompass.mirroredDirection', {
																name: displayDirection(intent.facing),
																source: displayDirection(source)
															})}
												</option>
											{/each}
										</select>
									{/if}
									<ToolRow
										icon={PersonStanding}
										label={t('frameEditor.standing.edit')}
										detail={t('frameEditor.standing.context', {
											dir: displayDirection(standingChoice.scope.sourceFacing)
										})}
										aside=""
										opens
										trail="characterWindow.standingJoints"
										onclick={editStanding}
									/>
								{/if}
							</div>{:else}<p class="muted small">{t('characterWindow.frameLocked')}</p>{/if}
					</div>
				</WindowSection>
				{#if editable}<WindowSection label={t('setup.appearance')} bind:open={open.description}>
						<div class="window-body">
							<label class="field">
								<span class="faint small">{t('setup.appearanceSaveHelp')}</span>
								<textarea
									class="bu-input input"
									rows="3"
									maxlength="2000"
									aria-label={t('setup.appearance')}
									placeholder={t('setup.appearancePlaceholder')}
									disabled={initialDescription === undefined}
									bind:value={description}
									oninput={() => (descriptionSaved = false)}></textarea>
							</label>
							<button
								class="bu-action btn"
								data-variant="outline"
								onclick={saveAppearance}
								disabled={savingDescription ||
									!description.trim() ||
									description.trim() === initialDescription}>{t('setup.saveDescription')}</button
							>
							{#if descriptionSaved}<p class="faint small" role="status">
									{t('setup.descriptionSaved')}
								</p>{/if}
							{#if descriptionError}<p class="bu-notice" data-tone="warning" role="alert">
									{displayMessage(descriptionError)}
								</p>{/if}
						</div>
					</WindowSection>{/if}
				<WindowSection
					label={t('characterWindow.costSection')}
					state={withItems ? { text: withItems, tone: 'neutral' } : undefined}
					bind:open={open.cost}
				>
					<div class="window-body">
						{#if base}<GenerationDetails {m} it={base} {extra} part="cost" />{/if}
						<div class="tool-list">
							<div class="tool-slot" data-tool="cost">
								<ToolRow
									{...{
										icon: Calculator,
										label: t('characterActions.costEstimate'),
										detail: t('characterWindow.costEstimateDetail'),
										aside: '',
										opens: true,
										trail: 'characterWindow.costEstimate',
										onclick: () => tool('cost')
									}}
								/>
							</div>
						</div>
					</div>
				</WindowSection>
				<WindowSection label={t('itemPane.aboutSection')} bind:open={open.about}>
					<div class="window-body">
						{#if base}<GenerationDetails {m} it={base} part="about" />{:else}<p class="faint small">
								{t('detailsSheet.noGenerationDetailsWereSavedForThis')}
							</p>{/if}
					</div>
				</WindowSection>
			</div>
		</div>
	{:else}<p class="faint small" role="status">{t('common.loading')}</p>{/if}

	{#if viewer && m}
		<SpritePreview
			title={name}
			views={viewerViews}
			view={viewer.view}
			durations={m.rig.animations.find((clip) => clip.id === viewer?.anim)?.frames.map((f) => f.ms)}
			moves={{
				clips,
				moveRefs,
				selected: viewer.anim,
				onselect: (key) => {
					if (viewer) viewer = { ...viewer, anim: key };
				}
			}}
			edit={localDeveloperToolsEnabled() && editable
				? {
						label: t('frameEditor.unified.openBody'),
						intent: (facing, occurrence) =>
							viewer ? bodyEditIntent(viewer.anim, facing, occurrence) : undefined
					}
				: undefined}
			onclose={() => (viewer = null)}
		/>
	{/if}
	{#if standingIntent}
		<Lazy
			load={loadFrameEditor}
			sheet={false}
			intent={standingIntent}
			close={closeStandingEditor}
			onLoadError={closeStandingEditor}
		/>
	{/if}
</ObjectWindow>

<style>
	.character-body {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
	}
	.window-sections {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		border-block-start: 1px solid var(--bu-line);
	}
	/* Marks a tool's row for focus on return, without a box of its own. */
	.tool-slot {
		display: contents;
	}
	.tool-list {
		display: grid;
		gap: 8px;
	}
	.open-character {
		min-width: 140px;
		min-height: 44px;
	}
</style>
