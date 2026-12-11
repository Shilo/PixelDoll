<script lang="ts">
	// New state, a creation screen: Pose (name, source move or state, frame) and Change (keep the pose free, or edit it
	// with PixelLab). The stage shows the chosen frame through the presentation override (experience.frozen), which the
	// source bar and the Pose section share. The input stays in formDrafts.state when the screen is left (Back, Escape,
	// browser Back, Connect) and comes back when it opens again for the same character.
	import { untrack } from 'svelte';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import CreationPanel from './CreationPanel.svelte';
	import PaidAction from './PaidAction.svelte';
	import type { CreationSection } from './creationPanel.ts';
	import ReportButton from '../ReportButton.svelte';
	import PromptField from '../PromptField.svelte';
	import PromptSuggestions from '../PromptSuggestions.svelte';
	import Sprite from '../Sprite.svelte';
	import { promptSuggestions } from '../promptSuggestions.svelte.ts';
	import type { PromptSuggestion } from '../promptSuggestions.ts';
	import { RIDING_STATE } from '../experience/presentation.ts';
	import { closeCreation, experience } from '../experience/state.svelte.ts';
	import { croppedThumbnail } from '../experience/thumbnails.svelte.ts';
	import type { EnhanceSpec } from '../promptEnhance.ts';
	import { app, getKeyRevision } from '../../lib/app.svelte.ts';
	import { cellImg } from '../../lib/compose/compose.ts';
	import { playbackClips } from '../../lib/runtime/timeline.js';
	import { displayNestedMessage } from '../../lib/i18n.ts';
	import { errorMessage, LocalizedError, message, type Message } from '../../lib/message.ts';
	import { DEFAULT_MOVE } from '../../lib/rig/rig.ts';
	import { moveLabel } from '../model.ts';
	import { choiceLabel, MODEL_NAMES, type OptionPrice } from '../modelPickers.ts';
	import { displayDirectionList } from '../displayDirectionProblem.ts';
	import { displayMove } from '../displayMove.ts';
	import { Copy, Import, WandSparkles } from '../icons.ts';
	import {
		captureState,
		stateCaptureId,
		stateCaptureNameIssue,
		stateCaptureSource,
		stateId,
		stateSourceClips
	} from '../moveActions.svelte.ts';
	import ReferenceField from '../ReferenceField.svelte';
	import { bodyClipThumbnail } from '../moveThumbnails.ts';
	import { formDrafts } from '../formDrafts.ts';
	import {
		activeStoredProject,
		doc,
		isDemo,
		openImport,
		openProject,
		store,
		toast,
		ui,
		withKey,
		withStateHandoff
	} from '../state.svelte.ts';
	import {
		prepareState,
		quoteStateModels,
		stateModelInput,
		type PreparedState
	} from '../stateGeneration.ts';
	import type { StateGenerationCost, StateGenerationModel } from '../stateGenerationPlan.ts';
	import ModelPicker from '../ModelPicker.svelte';
	import { stateCostText } from '../stateCost.ts';
	import { canGuideRidingState, ridingStateJoints } from '../ridingStatePlan.ts';
	import { generateState } from '../stateJobs.svelte.ts';
	import { stateAttempts } from '../stateRecovery.ts';
	import {
		openingCreationSettings,
		resolveStateModelPreference,
		stateModels
	} from '../creationSettings.ts';
	import { stateGenerationSource, type StateSourceFrame } from '../stateGenerationSource.ts';
	import { isSubmitShortcut } from '../submitShortcut.ts';

	let { compact }: { compact: boolean } = $props();

	const formId = $props.id();
	const projectId = doc.id;
	const referenceMax = { width: 512, height: 512 };
	const saved = formDrafts.state?.projectId === projectId ? formDrafts.state : undefined;

	const project = $derived(doc.id === projectId ? store.project : null);
	const manifest = $derived(project?.manifest);
	const clipIds = $derived(manifest?.rig.animations.map(({ id }) => id) ?? []);
	const clips = $derived(stateSourceClips(manifest));
	// Moves, then states, as the playback picker groups them.
	const sourceTiles = $derived(
		playbackClips(clips).sort((a, b) => Number(a.kind === 'state') - Number(b.kind === 'state'))
	);
	const body = $derived(manifest?.items.find(({ id }) => id === manifest.rig.baseItem)?.layers[0]);
	const clipName = (id: string) => displayMove(id, clipIds);
	const lastFrame = (id: string) =>
		Math.max(0, (manifest?.rig.animations.find((clip) => clip.id === id)?.frames.length ?? 1) - 1);

	// Moves awaiting review and States still generating keep their names.
	const reservedNames = () => [
		...Object.keys(store.moveReviews),
		...stateAttempts({ stateGenerations: store.stateAttempts }).map(({ id }) => id)
	];
	function initialSource(): StateSourceFrame {
		const sources = stateSourceClips(store.project?.manifest);
		const has = (id: string) => sources.some((clip) => clip.id === id);
		// A move's own New state starts from that move, over the saved input's source.
		if (
			ui.stateCaptureMove &&
			has(ui.stateCaptureMove) &&
			ui.stateCaptureMove !== saved?.source.clip
		)
			return { clip: ui.stateCaptureMove, frame: lastFrame(ui.stateCaptureMove) };
		if (saved && has(saved.source.clip)) return saved.source;
		const clip = has(DEFAULT_MOVE) ? DEFAULT_MOVE : (sources[0]?.id ?? DEFAULT_MOVE);
		return { clip, frame: lastFrame(clip) };
	}
	function suggestedName(sourceId: string, chosen = '') {
		const current = store.project?.manifest;
		const root =
			chosen ||
			(stateCaptureId(sourceId === DEFAULT_MOVE ? 'standing' : moveLabel(sourceId)).slice(0, 48) ||
				'state') + '-pose';
		let candidate = root;
		for (
			let suffix = 2;
			current && stateCaptureNameIssue(current, candidate, reservedNames());
			suffix++
		)
			candidate = root + '-' + suffix;
		return moveLabel(candidate);
	}

	const start = untrack(initialSource);
	const startDirection = untrack(() => ui.dir);
	// The stage, the source bar and the Pose section show and change this one source frame.
	experience.frozen = { clip: start.clip, frame: start.frame, direction: startDirection };
	const frozen = $derived(
		experience.frozen ?? { clip: start.clip, frame: start.frame, direction: startDirection }
	);
	const clip = $derived(frozen.clip);
	const frame = $derived(frozen.frame);
	const keepsDraft = saved?.source.clip === start.clip;
	let name = $state(keepsDraft && saved ? saved.name : untrack(() => suggestedName(start.clip)));
	// A typed name sticks; an untouched suggestion follows the chosen source.
	let named = $state(keepsDraft && !!saved?.named);
	let editing = $state(saved?.editing ?? false);
	let description = $state(saved?.description ?? '');
	// The Riding idea stays pressed through edits, like a move template, until it is pressed again, another pose is
	// picked or the instructions are cleared. The instructions stay editable and are sent as shown.
	let ridingIdea = $state(saved?.riding ?? false);
	const savedModel = saved ? undefined : openingCreationSettings('states').model;
	const initialModel =
		saved?.model ??
		untrack(() => {
			const current = store.project;
			const source = current && stateGenerationSource(current, start);
			return resolveStateModelPreference(
				savedModel ?? 'pro',
				source
					? {
							cellSize: source.size,
							facingIds: source.views.map(({ direction }) => direction)
						}
					: undefined
			);
		});
	let model = $state<StateGenerationModel>(initialModel);
	let modelEdited = $state(saved?.modelEdited ?? false);
	let reference = $state.raw(saved?.reference);
	let referenceLoading = $state(false);

	// Kept for this session: Back, Connect and every other way out leave the input as it is.
	$effect(() => {
		formDrafts.state = {
			projectId,
			source: { clip, frame },
			name,
			named,
			editing,
			description,
			riding: ridingIdea,
			model,
			modelEdited,
			reference
		};
	});

	// The free copy compares against the version seen when this source was chosen.
	let pinned = $state(
		untrack(() => store.project && stateCaptureSource(store.project.manifest, start.clip)?.version)
	);
	let stale = $state(false);
	let busy = $state<'common.loading' | 'stateGeneration.generating' | 'stateCapture.saving' | null>(
		null
	);
	let failure = $state<Message | string>('');
	type Quoted = {
		source: StateSourceFrame;
		name: string;
		description: string;
		model: StateGenerationModel;
		reference?: typeof reference;
	};
	let quoted = $state.raw<{ prepared: PreparedState; draft: Quoted } | null>(null);
	// The edit is priced for free as the form settles; Generate state only runs once the shown price matches it.
	let pricing = $state(false);
	let priceFailure = $state<Message | string>('');
	/** The exception behind `priceFailure`, for Report. */
	let priceCause = $state.raw<unknown>();
	let priceRetry = $state(0);

	const source = $derived<StateSourceFrame>({ clip, frame });
	const capture = $derived(manifest && stateCaptureSource(manifest, clip));
	const views = $derived(project && stateGenerationSource(project, source));
	const total = $derived(capture?.move.frames.length ?? 0);
	const changed = $derived(
		stale || doc.id !== projectId || (!!pinned && capture?.version !== pinned)
	);
	const id = $derived(stateId(name));
	// PixelLab has no enhancer for edit instructions. The animation enhancer is the one that reads images: it grounds the
	// text in the source frame and, with a reference, describes the change from the source pose toward it.
	const enhanceSpec = $derived.by((): EnhanceSpec | null => {
		const cell = capture?.move.frames[frame]?.cell;
		if (!project || !body || cell === undefined) return null;
		const image =
			cellImg(project, body, clip, frozen.direction, cell) ??
			project.manifest.rig.directions
				.map(({ id }) => cellImg(project, body, clip, id, cell))
				.find(Boolean);
		return image ? { kind: 'pose', first: image, last: reference?.base64 } : null;
	});
	const enhanceScope = `state-enhance:${projectId}:${crypto.randomUUID()}`;
	const nameIssue = $derived(
		project && stateCaptureNameIssue(project.manifest, id, reservedNames())
	);
	const connected = $derived(!!app.key && !app.keyRejected);
	const flashReference = $derived(model === 'pro-flash' && !!reference);
	const ridingGuideAvailable = $derived(
		!!(ridingIdea && !reference && manifest && views && canGuideRidingState(manifest.rig, source))
	);
	const guided = $derived(model === 'pro' && ridingGuideAvailable);
	const ridingBinding = $derived.by(() => {
		if (!ridingGuideAvailable || !views || !manifest) return;
		const standingRevisions = activeStoredProject(projectId)?.standingRevisions;
		return ridingStateJoints({ id: projectId, manifest, standingRevisions }, source, views)
			?.binding;
	});
	const sourceReady = $derived(!!views && !changed);
	const editReady = $derived(!!(description.trim() || (model !== 'pixen' && reference)));
	const quote = $derived(
		quoted &&
			editing &&
			connected &&
			quoted.prepared.keyRevision === getKeyRevision() &&
			quoted.prepared.sourceVersion === views?.version &&
			quoted.draft.source.clip === clip &&
			quoted.draft.source.frame === frame &&
			quoted.draft.name === name &&
			quoted.draft.description === description &&
			quoted.draft.model === model &&
			Boolean(quoted.prepared.guided) === guided &&
			(!guided || quoted.prepared.guideBinding === ridingBinding) &&
			quoted.draft.reference === reference
			? quoted.prepared
			: null
	);
	const formReady = $derived(sourceReady && !nameIssue && (!editing || editReady));

	// What blocks the action, and the control pressing it moves focus to.
	const blocker = $derived.by((): { text: string; field: () => HTMLElement | null } | undefined => {
		const byId = (suffix: string) => () => document.getElementById(`${formId}-${suffix}`);
		if (changed) return { text: t('creation.blockers.reloadSource'), field: byId('reload') };
		if (!views) return { text: t('creation.blockers.frame'), field: checkedFrame };
		if (nameIssue) return { text: t('creation.blockers.name'), field: byId('name') };
		if (editing && !editReady && !referenceLoading)
			return { text: t('creation.blockers.describe'), field: byId('instructions') };
	});
	const checkedFrame = () =>
		document.querySelector<HTMLElement>(
			`#${CSS.escape(formId)}-frames [aria-checked=true], #${CSS.escape(formId)}-sources [aria-checked=true]`
		);

	function chooseClip(next: string, reloading = false) {
		if ((busy && !reloading) || !project || !experience.frozen) return;
		experience.frozen.clip = next;
		experience.frozen.frame = lastFrame(next);
		pinned = stateCaptureSource(project.manifest, next)?.version;
		stale = false;
		failure = '';
		if (!named) name = autoName(next);
	}
	function chooseFrame(next: number) {
		if (busy || !experience.frozen) return;
		experience.frozen.frame = next;
		failure = '';
	}
	// An untyped name follows the pressed idea: Riding keeps the id mounted riding looks for in every language; other
	// ideas use their title, and the source's default name returns once none applies.
	function autoName(sourceId: string) {
		if (ridingIdea) return suggestedName(sourceId, RIDING_STATE);
		const idea = promptSuggestions('state.pose').find(
			({ action, prompt }) => !action && prompt.trim() === description.trim()
		);
		return suggestedName(sourceId, idea ? stateCaptureId(idea.title).slice(0, 48) : '');
	}
	function pickIdea(idea: PromptSuggestion) {
		if (busy) return;
		failure = '';
		if (idea.action === RIDING_STATE && ridingIdea) ridingIdea = false;
		else {
			description = idea.prompt;
			ridingIdea = idea.action === RIDING_STATE;
		}
		if (!named) name = autoName(clip);
	}
	function describe(text: string) {
		description = text;
		if (!text.trim()) ridingIdea = false;
		if (!named) name = autoName(clip);
	}
	// Reads the saved character again (paid quotes read storage), keeping the input.
	function reloadSource() {
		void run('common.loading', async () => {
			await openProject(projectId, { quiet: true });
			const current = doc.id === projectId ? store.project?.manifest : undefined;
			if (!current || !experience.frozen) return;
			quoted = null;
			const latest = stateCaptureSource(current, clip);
			if (!latest) {
				const fallback = stateSourceClips(current);
				const next = fallback.find(({ id }) => id === DEFAULT_MOVE) ?? fallback[0];
				if (next) chooseClip(next.id, true);
				return;
			}
			pinned = latest.version;
			experience.frozen.frame = Math.min(frame, latest.move.frames.length - 1);
			stale = false;
		});
	}

	async function run(action: NonNullable<typeof busy>, work: () => Promise<void>) {
		if (busy) return;
		busy = action;
		failure = '';
		try {
			await work();
		} catch (error) {
			failure = errorMessage(error);
			markStale(failure);
		} finally {
			busy = null;
		}
	}
	// A saved source that changed or vanished elsewhere offers Reload source instead of retrying it.
	function markStale(error: Message | string) {
		if (
			typeof error !== 'string' &&
			(error.key === 'stateGeneration.changed' || error.key === 'stateGeneration.sourceUnavailable')
		)
			stale = true;
	}
	// The input is used up: the next New state starts fresh.
	function finish() {
		delete formDrafts.state;
		if (experience.creation?.projectId === projectId) closeCreation();
	}

	function press() {
		if (busy || ui.waitingForTab) return;
		if (!editing) return createCopy();
		if (!connected) return connect();
		generate();
	}

	function createCopy() {
		const version = pinned;
		if (!version || !formReady) return;
		void run('stateCapture.saving', async () => {
			try {
				await captureState(projectId, clip, frame, id, version);
				finish();
			} catch (cause) {
				const error = errorMessage(cause);
				if (typeof error === 'string' || error.key !== 'stateCapture.concurrentEdit') throw cause;
				// The changed-source notice explains this; choosing the source again refreshes it.
				stale = true;
				if (doc.id === projectId) await openProject(projectId, { quiet: true });
			}
		});
	}

	// Connect opens over this screen, which stays as it is under it; the price shows once connected.
	function connect() {
		withKey(() => {});
	}

	$effect(() => {
		if (!editing || !connected || !formReady || busy || !views) return;
		// Reprice after any change the quote depends on, once typing pauses.
		void [
			clip,
			frame,
			name,
			description,
			model,
			reference,
			guided,
			guided ? ridingBinding : undefined,
			views.version,
			priceRetry
		];
		const timer = setTimeout(() => void price(), 400);
		return () => clearTimeout(timer);
	});

	let priceRequest = 0;
	async function price() {
		if (!views) return;
		const draft: Quoted = { source: { clip, frame }, name, description, model, reference };
		const version = views.version;
		const binding = guided ? ridingBinding : undefined;
		const request = ++priceRequest;
		pricing = true;
		priceFailure = '';
		priceCause = undefined;
		try {
			const input = stateModelInput(draft.model, draft.description, draft.reference);
			const prepared = await prepareState(
				projectId,
				draft.source,
				id,
				input.description,
				draft.model,
				input.reference,
				guided
			);
			if (request !== priceRequest) return;
			if (prepared.sourceVersion !== version || prepared.guideBinding !== binding)
				throw new LocalizedError(
					'The source or quote changed. Check the cost again before generating.',
					'stateGeneration.changed'
				);
			quoted = { prepared, draft };
		} catch (error) {
			if (request !== priceRequest) return;
			priceFailure = errorMessage(error);
			priceCause = error;
			markStale(priceFailure);
		} finally {
			if (request === priceRequest) pricing = false;
		}
	}

	// The open Model list prices every model for this input, once per input; it is checked again when opened after a change.
	type ModelCosts = Partial<Record<StateGenerationModel, StateGenerationCost | null>>;
	const listDraft = () => ({
		key: app.key,
		version: views?.version,
		clip,
		frame,
		reference,
		riding: ridingGuideAvailable,
		ridingBinding,
		// Only very long instructions change a model's route (the managed Pro State takes up to 1000 characters).
		long: Array.from(description.trim()).length > 1000
	});
	type ListDraft = ReturnType<typeof listDraft>;
	const sameDraft = (left: ListDraft, right: ListDraft) =>
		(Object.keys(left) as (keyof ListDraft)[]).every((key) => left[key] === right[key]);
	let modelCosts = $state.raw<{ draft: ListDraft; costs?: ModelCosts }>();

	function priceModels() {
		if (!connected || !sourceReady) return;
		const draft = listDraft();
		if (modelCosts && sameDraft(modelCosts.draft, draft)) return;
		modelCosts = { draft };
		void quoteStateModels(
			projectId,
			{ clip, frame },
			description,
			reference,
			stateModels,
			draft.riding
		).then(
			(costs) => {
				if (modelCosts?.draft === draft) modelCosts = { draft, costs };
			},
			// The saved character could not be read: every model shows Unavailable, and Generate's own quote explains why.
			() => {
				if (modelCosts?.draft === draft) modelCosts = { draft, costs: {} };
			}
		);
	}
	// While the list is open, a change to the input prices the models again (priceModels skips an unchanged input).
	let listOpen = $state(false);
	$effect(() => {
		if (listOpen) priceModels();
	});
	const modelPrices = $derived.by((): Partial<Record<StateGenerationModel, OptionPrice>> => {
		const all = (price: OptionPrice) =>
			Object.fromEntries(stateModels.map((option) => [option, price]));
		if (!connected) return all({ kind: 'connect' });
		if (!modelCosts || !sameDraft(modelCosts.draft, listDraft())) return {};
		const costs = modelCosts.costs;
		if (!costs) return all({ kind: 'pending' });
		return Object.fromEntries(
			stateModels.map((option): [StateGenerationModel, OptionPrice] => {
				// Pixen takes no picture, so a picture-only edit leaves it nothing to do.
				if (option === 'pixen' && reference && !description.trim())
					return [option, { kind: 'unfit' }];
				const cost = costs[option];
				return [
					option,
					cost
						? {
								kind: 'priced',
								min: cost.minGenerations,
								max: cost.maxGenerations,
								fixed: cost.kind === 'fixed'
							}
						: { kind: 'unavailable' }
				];
			})
		);
	});

	function generate() {
		if (!quote || !formReady || busy || ui.waitingForTab) return;
		const prepared = quote;
		// Pro Flash with a reference sends no instructions, so the Riding idea was not used.
		const riding = ridingIdea && !flashReference;
		const stateName = moveLabel(id);
		withStateHandoff(() => {
			if (quote !== prepared || !formReady || busy || riding !== (ridingIdea && !flashReference))
				return;
			quoted = null;
			void run('stateGeneration.generating', async () => {
				await generateState(prepared, riding);
				if (prepared.jointFit && doc.id === projectId)
					await openProject(projectId, { quiet: true });
				// Like a Move, it carries on in the background: the States list shows it until it is reviewed.
				ui.tab = 'states';
				toast(message('creation.stateStarted', { name: stateName }));
				finish();
			});
		});
	}

	const sections = $derived<CreationSection[]>([
		{
			id: 'pose',
			label: t('creation.pose'),
			value: poseValue(),
			changed: named || clip !== start.clip || frame !== start.frame
		},
		{
			id: 'change',
			label: t('creation.change'),
			value: t(editing ? 'creation.editValue' : 'creation.keepValue'),
			changed: editing
		}
	]);
	function poseValue() {
		return total > 1
			? t('creation.sourceFrame', { source: clipName(clip), frame: formatNumber(frame + 1) })
			: clipName(clip);
	}
	let panel = $state<CreationPanel>();
	const actionLabel = $derived(
		t(
			busy === 'stateCapture.saving'
				? 'stateCapture.saving'
				: !editing
					? 'stateCapture.title'
					: connected
						? 'stateGeneration.generate'
						: 'connectSheet.titleConnectPixelLab'
		)
	);
	const waitingForPrice = $derived(editing && connected && !quote);
	function frameImage(index: number) {
		const cell = capture?.move.frames[index]?.cell;
		if (!project || !body || cell === undefined) return null;
		const image = cellImg(project, body, clip, frozen.direction, cell);
		return image && croppedThumbnail(image);
	}
</script>

<CreationPanel bind:this={panel} {sections} {section} footer={receipt} />

{#snippet section(sectionId: string)}
	{#if sectionId === 'pose'}
		<div class="field">
			<label class="label" for="{formId}-name">{t('stateCapture.name')}</label>
			<input
				id="{formId}-name"
				class="bu-input input"
				type="text"
				bind:value={name}
				disabled={!!busy}
				maxlength="64"
				aria-invalid={!!nameIssue}
				oninput={() => {
					named = true;
					failure = '';
				}}
			/>
			{#if nameIssue}
				<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
					{t(nameIssue)}
				</p>
			{:else if name.trim() !== moveLabel(id)}
				<p class="muted small">{t('stateCapture.savedAs', { name: moveLabel(id) })}</p>
			{/if}
		</div>
		<div class="field">
			<span class="label" id="{formId}-source-label">{t('stateCapture.source')}</span>
			<div
				id="{formId}-sources"
				class="source-tiles"
				role="radiogroup"
				aria-labelledby="{formId}-source-label"
			>
				{#each sourceTiles as option (option.key)}
					{@const checked = option.key === clip}
					{@const art = project && bodyClipThumbnail(project, option.key, frozen.direction)}
					<button
						class="bu-tile source-tile"
						type="button"
						role="radio"
						aria-checked={checked}
						tabindex={checked ? 0 : -1}
						aria-disabled={!!busy}
						data-trail="newState.source"
						onclick={() => chooseClip(option.key)}
						><span class="bu-tile-art"
							>{#if art}{@const cropped = croppedThumbnail(art)}{#if cropped}<Sprite
										img={cropped}
										k={1}
										fitToBox
										label=""
									/>{/if}{/if}</span
						><span class="bu-tile-label">{clipName(option.key)}</span></button
					>
				{/each}
			</div>
		</div>
		{#if total > 1}
			<div class="field">
				<span class="label" id="{formId}-frame-label">{t('creation.frame')}</span>
				<div
					id="{formId}-frames"
					class="bu-frame-strip frame-strip"
					role="radiogroup"
					aria-labelledby="{formId}-frame-label"
				>
					{#each { length: total }, index (index)}
						{@const checked = index === frame}
						{@const image = frameImage(index)}
						<button
							class="bu-frame"
							type="button"
							role="radio"
							aria-checked={checked}
							tabindex={checked ? 0 : -1}
							aria-disabled={!!busy}
							aria-label={t('stage.framePosition', { frame: index + 1, total })}
							data-trail="newState.frame"
							onclick={() => chooseFrame(index)}
							>{#if image}<Sprite img={image} k={1} fitToBox label="" />{/if}</button
						>
					{/each}
				</div>
			</div>
		{/if}
		{#if changed}
			<div class="bu-notice source-changed" data-size="compact" data-tone="warning" role="status">
				<p>{t('stateCapture.concurrentEdit')}</p>
				<button
					id="{formId}-reload"
					class="bu-btn"
					data-variant="outline"
					type="button"
					data-trail="stateCapture.reload"
					onclick={reloadSource}>{t('stateCapture.reload')}</button
				>
			</div>
		{:else if !views}
			<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
				{t('stateCapture.unavailable')}
			</p>
		{/if}
		{#if !isDemo()}
			<!-- Bringing states in from a ZIP is a different task from making one: a quiet way there, at the end. -->
			<button
				class="bu-action import-link"
				data-variant="quiet"
				type="button"
				aria-haspopup="dialog"
				data-trail="newState.import"
				disabled={!!busy}
				onclick={() => openImport('states')}
				><Import size={16} />{t('moveImport.importStates')}</button
			>
		{/if}
	{:else}
		<div class="change-tiles" role="radiogroup" aria-label={t('creation.change')}>
			{#each [false, true] as edit (edit)}
				{@const label = t(edit ? 'stateCapture.changePose' : 'creation.keepPose')}
				<button
					class="bu-tile change-tile"
					type="button"
					role="radio"
					aria-checked={editing === edit}
					tabindex={editing === edit ? 0 : -1}
					aria-disabled={!!busy}
					aria-label={label}
					aria-describedby="{formId}-change-{edit ? 'paid' : 'free'}"
					data-trail="newState.change"
					onclick={() => {
						if (!busy) editing = edit;
					}}
					><span class="bu-tile-art"
						>{#if edit}<WandSparkles size={24} />{:else}<Copy size={24} />{/if}</span
					><span class="bu-tile-label">{label}</span><span
						class="change-note"
						id="{formId}-change-{edit ? 'paid' : 'free'}"
						>{t(edit ? 'creation.paid' : 'creation.free')}</span
					></button
				>
			{/each}
		</div>
		{#if editing}
			<p class="muted small">{t('stateCapture.changeHint')}</p>
			{#if !flashReference}
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div
					class="field"
					onkeydown={(event) => {
						if (!(event.target instanceof HTMLTextAreaElement) || !isSubmitShortcut(event)) return;
						event.preventDefault();
						if (blocker) blocker.field()?.focus();
						else press();
					}}
				>
					<label class="label" for="{formId}-instructions">{t('stateGeneration.description')}</label
					>
					<PromptField
						id="{formId}-instructions"
						value={description}
						onvalue={describe}
						spec={enhanceSpec}
						activity={{ scope: enhanceScope, label: 'Enhance State instructions' }}
						maxOutput={model === 'pixen' && !guided ? 500 : 2000}
						enhanceDisabled={!!busy}
						disabled={!!busy}
						keyshortcuts="Control+Enter Meta+Enter"
					/>
					<PromptSuggestions
						label={t('stateCapture.poseIdeas')}
						value={description}
						suggestions={promptSuggestions('state.pose')}
						active={ridingIdea ? RIDING_STATE : undefined}
						onpick={pickIdea}
					/>
				</div>
			{/if}
			<ReferenceField
				bind:value={reference}
				bind:loading={referenceLoading}
				max={referenceMax}
				hint={t(
					model === 'pixen'
						? 'stateGeneration.pixenReference'
						: model === 'pro-flash'
							? 'stateGeneration.flashReference'
							: 'stateGeneration.reference'
				)}
				disabled={!!busy || model === 'pixen'}
			/>
			{#if !guided}
				{#if !modelEdited && savedModel !== undefined && initialModel !== savedModel}
					<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
						{t('creationSettings.fallback', {
							setting: t('modelPicker.title'),
							value: choiceLabel('state', 'pro')
						})}
					</p>
				{/if}
				<div class="field">
					<label class="label" for={`${formId}-model`}>{t('modelPicker.title')}</label>
					<ModelPicker
						picker="state"
						id={`${formId}-model`}
						value={model}
						prices={modelPrices}
						onopen={() => (listOpen = true)}
						onclose={() => (listOpen = false)}
						onpick={(next) => {
							modelEdited = true;
							model = next;
						}}
						disabled={!!busy || referenceLoading}
					/>
				</div>
			{/if}
			{#if quote}
				{@const managed = quote.plan?.endpoint === '/create-character-state'}
				<div class="bu-notice" data-size="compact" data-tone="neutral" role="status">
					<div>
						{#if managed}
							<p>
								{t('stateGeneration.managed', { parent: quote.parentName || clipName(clip) })}
							</p>
						{:else}
							<p>{t('stateGeneration.localOnly')}</p>
							{#if guided}<p>{MODEL_NAMES.skeletonV3}</p>{/if}
							{#if quote.jointFit?.directions.length}
								<p>
									{t('stateGeneration.ridingJointChecks', {
										directions: displayDirectionList(quote.jointFit.directions),
										gens: formatNumber(quote.jointFit.quote.generations)
									})}
								</p>
							{/if}
						{/if}
						{#if quote.measureJoints}<p>
								{t('stateGeneration.jointChecks', { gens: formatNumber(quote.measureJoints) })}
							</p>{/if}
						{#if quote.plan?.endpoint === '/transfer-outfit-v2'}<p>
								{t('stateGeneration.transfer')}
							</p>{/if}
						{#if quote.plan?.warnings.includes('sheet-quality-unverified')}<p>
								{t('stateGeneration.sheetWarning')}
							</p>{/if}
					</div>
				</div>
			{/if}
		{/if}
	{/if}
{/snippet}

{#snippet receipt()}
	<PaidAction
		recap={[
			{
				text: poseValue(),
				onclick: () => void panel?.jump('pose', checkedFrame())
			}
		]}
		{note}
		{alerts}
		blocker={blocker?.text}
		label={actionLabel}
		estimate={quote ? stateCostText(quote.cost) : undefined}
		busy={!!busy || !!ui.waitingForTab || waitingForPrice || referenceLoading}
		retry={editing && connected && priceFailure && !quote && !pricing && !busy
			? () => priceRetry++
			: undefined}
		{compact}
		onpress={press}
		onblocked={() => {
			const field = blocker?.field();
			if (!field) return;
			const sectionId = field
				.closest<HTMLElement>('.creation-section')
				?.id.replace('creation-', '');
			if (sectionId) void panel?.jump(sectionId, field);
		}}
	/>
{/snippet}

{#snippet note()}
	{#if !editing}
		<span>{t('stateCapture.noCredits')}</span>
	{:else if quote}
		<strong>{stateCostText(quote.cost)}</strong>
	{:else if pricing}
		<span>{t('stateGeneration.quoting')}</span>
	{:else}
		<span>{t('stateGeneration.costFirst')}</span>
	{/if}
	<span>{t('stateCapture.noEquipment')}</span>
{/snippet}

{#snippet alerts()}
	{#if busy}<p class="faint small" role="status">{t(busy)}</p>{/if}
	{#if failure}<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
			{displayNestedMessage(failure)}<ReportButton error={failure} />
		</p>{/if}
	{#if priceFailure && editing}<p
			class="bu-notice"
			data-size="compact"
			data-tone="danger"
			role="alert"
		>
			{displayNestedMessage(priceFailure)}<ReportButton
				error={priceCause ?? priceFailure}
				message={typeof priceFailure === 'object' ? priceFailure : undefined}
			/>
		</p>{/if}
{/snippet}

<style>
	.field p {
		margin: 0;
	}
	/* Tiles at least 80 px wide, as many as fit. */
	.source-tiles,
	.change-tiles {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(88px, 1fr));
		gap: 8px;
		padding: 4px;
		margin: -4px;
	}
	.source-tile {
		height: 96px;
	}
	/* Room for each choice's whole name. */
	.change-tiles {
		grid-template-columns: repeat(auto-fill, minmax(136px, 1fr));
	}
	.change-tile {
		min-height: 96px;
	}
	.change-note {
		color: var(--bu-muted);
		font-size: 12px;
	}
	.frame-strip {
		margin-inline: -5px;
	}
	.frame-strip > :global(.bu-frame) {
		width: 48px;
		height: 48px;
	}
	.source-changed {
		display: grid;
		gap: 8px;
		justify-items: start;
	}
	.source-changed p {
		margin: 0;
	}
	.import-link {
		justify-self: start;
		gap: 6px;
		min-height: 44px;
		padding-inline: 4px;
	}
</style>
