<script lang="ts">
	import { Ring } from '@shilo/bronze-ui/svelte';
	import Sheet from './Sheet.svelte';
	import TierNotice from './TierNotice.svelte';
	import { GENERATION_RECOMMENDATION, tierDecision } from '../lib/pixellab/plans.ts';
	import { app, showUsdFunding } from '../lib/app.svelte.ts';
	import { customize } from './experience/state.svelte.ts';
	import { default as ApiPeek } from './ApiPeek.svelte';
	import { routes } from '../lib/pixellab/routes.ts';
	import { queue } from '../lib/pixellab/queue.ts';
	import { characterEnhanceInput } from './enhanceCharacter.ts';
	import { createPlan } from './apiPlans.ts';
	import { formDrafts } from './formDrafts.ts';
	import {
		clearCreatorDraft,
		readCreatorDraft,
		replaceCreatorDraft,
		saveCreatorDraft,
		savedCreatorDraft,
		waitingCreatorDraft
	} from './creatorDraft.ts';
	import { characterDraftWithDefaults, openingCreationSettings } from './creationSettings.ts';
	import Sprite from './Sprite.svelte';
	import { composeCell } from '../lib/compose/compose.ts';
	import { loadProject } from '../lib/store/project.ts';
	import type { Project } from '../lib/store/manifest.ts';
	import type { ClipQa } from '../lib/rig/clips.ts';
	import {
		createMinimumTier,
		reviewCreateResults,
		type CreatePaidOption,
		type CreatePaidReview,
		type CreateSpec
	} from './create.ts';
	import { estimate } from './movePricing.ts';
	import PaidReview from './PaidReview.svelte';
	import CharacterForm from './CharacterForm.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import CharacterActions from './CharacterActions.svelte';
	import { contextMenu } from '../lib/input/contextMenu.ts';
	import {
		CREATE_STEPS,
		autoFrame,
		bodyTypeOf,
		draftChanged,
		draftErrors,
		draftFromSpec,
		facingOf,
		freshSeed,
		newCharacterDraft,
		draftTyped,
		sideFacingAngleOf,
		styleOf,
		type CharacterDraft
	} from './characterConfig.ts';
	import { bodyQualityNote as plain } from './model.ts';
	import {
		ui,
		creates,
		generationPurchase,
		createPresentation,
		startCreate,
		studioRetrySpec,
		createRetrySpec,
		discardCreate,
		openProject,
		withKey,
		leavingCreatorForSheet
	} from './state.svelte.ts';
	import { Check, TriangleAlert } from './icons.ts';
	import { displayDirection, displayDirectionInSentence } from './displayDirection.ts';
	import { displayMove } from './displayMove.ts';
	import { displayError, displayMessage } from '../lib/i18n.ts';
	import { PreflightWarning, errorText, message } from '../lib/message.ts';
	import { formatNumber, getLocale, t } from 'whisper-i18n/svelte';
	import ProblemNotice from './ProblemNotice.svelte';
	import { POLICY_TEXT } from '../lib/pixellab/client.ts';
	const opening = createPresentation.id
		? newCharacterDraft()
		: characterDraftWithDefaults(openingCreationSettings('characters'));
	const creating = $derived(creates.find((run) => run.id === createPresentation.id));
	/** An attempt opened first: an unsent draft waits behind it, untouched, until the form shows. */
	let behindAttempt = creates.some((run) => run.id === createPresentation.id);
	let d = $state(
		(behindAttempt ? undefined : (formDrafts.character ?? readCreatorDraft())) ??
			structuredClone(opening)
	);
	// Typed text that leaving would lose, compared with the form as it opens, so a draft restored from a sheet opened
	// over this screen still counts; the choices around it keep their saved defaults.
	const typed = $derived(draftTyped(d, opening));
	// Choices and an image alone are worth keeping too, though leaving them asks nothing.
	const changed = $derived(draftChanged(d, opening));
	// Plain copies for the cleanup below, which would read state from before the change that removed this screen.
	/** The form shows, not an attempt. */
	let form = false;
	/** The text belongs to the attempt that shows, not to an unsent draft. */
	let sent = false;
	/** The form Edit setup opens: what the attempt was made from. */
	let setup: CharacterDraft | undefined;
	// Discarding an attempt shows the form for a moment before the sheet closes.
	let discardingAttempt = false;
	/** This screen is gone, though Edit setup may still be deleting its attempt. */
	let closed = false;
	// The draft is saved as it is typed, since closing the window leaves no time. startCreate clears it once the attempt
	// itself is saved, so the form never invites buying the same character twice.
	$effect(() => {
		form = !creating && !discardingAttempt;
		if (!form) return;
		sent = false;
		if (setup) d = setup;
		else if (behindAttempt) d = formDrafts.character ?? readCreatorDraft() ?? d;
		setup = undefined;
		behindAttempt = false;
		formDrafts.character = undefined;
		if (changed) saveCreatorDraft($state.snapshot(d));
		else clearCreatorDraft();
	});
	// A sheet opened over this screen (More, Connect, Activity) steps back to it with the draft intact; its X leaves
	// both and the draft waits for the next New character, as it does after canceling Connect. So does a draft behind an
	// attempt, but never the text that attempt was made from. Closing the form itself discards it.
	$effect(() => () => {
		closed = true;
		if (form) {
			formDrafts.character = leavingCreatorForSheet() ? $state.snapshot(d) : undefined;
			if (!formDrafts.character) clearCreatorDraft();
		} else if (changed && !sent) formDrafts.character ??= $state.snapshot(d);
	});
	/** The unsent draft that opening an attempt's setup would replace ('' is none), here or in another tab. */
	function waitingDraft() {
		const here = changed && !sent ? $state.snapshot(d) : formDrafts.character;
		const saved = waitingCreatorDraft();
		return here || (saved && saved !== creating?.draft?.saved) ? JSON.stringify([here, saved]) : '';
	}
	/** Edit setup's question about the draft it names. */
	let replacing = $state<{ draft: string; newer: boolean }>();
	async function editSetup() {
		if (!creating) return;
		const run = creating,
			waiting = waitingDraft();
		if (waiting && waiting !== replacing?.draft) {
			replacing = { draft: waiting, newer: !!replacing };
			return;
		}
		replacing = undefined;
		const made = run.draft;
		const next = $state.snapshot(made?.setup) ?? draftFromSpec($state.snapshot(run.spec));
		// The setup is saved before its attempt goes, so a failure or a closed window leaves at least one of them.
		const restore = replaceCreatorDraft(next);
		setup = next;
		if (!restore) {
			// No room to save it: the form still opens, and the stopped attempt stays in Activity.
			createPresentation.id = '';
			return;
		}
		// The draft it replaced goes at once: closing during the deletion must not bring it back over what is saved by then.
		const replaced = { parked: formDrafts.character, sent };
		formDrafts.character = undefined;
		sent = true;
		// Discarding also clears the draft an attempt was made from, which may equal the one just saved.
		run.draft = undefined;
		if (await discardCreate(run.id)) return;
		run.draft = made;
		setup = undefined;
		restore();
		if (closed) return;
		formDrafts.character = replaced.parked;
		sent = replaced.sent;
	}
	let characterActions = $state<CharacterActions>();
	let characterForm = $state<CharacterForm>();
	let enhancing = $state(false);
	let referenceLoading = $state(false);
	const frameSize = $derived(d.auto && Number.isFinite(d.body) ? autoFrame(d.body!) : d.frame);
	const issues = $derived(draftErrors(d));
	// Fit warnings never block: Create becomes Create anyway, which records the accepted warnings with the attempt.
	const accepted = $derived(
		issues.flatMap((issue) => (issue instanceof PreflightWarning ? [issue.id] : []))
	);
	const errors = $derived(issues.filter((issue) => !(issue instanceof PreflightWarning)));
	// A draft that lost its image would buy a different character, so the person adds it again or gives it up.
	const imageMissing = $derived(!!d.referenceMissing && !d.reference);
	// The first thing stopping Create, said beside the button so it is in view on every screen size.
	const blocker = $derived(
		imageMissing
			? t('create.form.reference.chooseAgain')
			: errors[0]?.translation.key === 'create.config.errors.promptRequired'
				? t('create.sheet.describeFirst')
				: errors[0]
					? displayError(errors[0])
					: ''
	);
	const costId = $props.id();
	const blockerId = costId + '-blocker';
	const fundingId = costId + '-funding';
	const enhanceScope = `enhance:${crypto.randomUUID()}`;
	const enhanceTargets = $derived(
		(['details', 'prompt'] as const).map((target) => ({
			scope: `character-${target}-enhance`,
			label: t(target === 'details' ? 'create.form.enhanceDetails' : 'create.form.enhancePrompt'),
			activityScope: `${enhanceScope}:${target}`,
			plan: [
				{
					...routes.enhanceCharacterV3Prompt(characterEnhanceInput(d)),
					label:
						target === 'details' ? 'Enhance character details' : 'Enhance exact character prompt',
					generations: 0.05
				}
			]
		}))
	);
	const reference = $derived(d.reference);
	const formSpec = $derived<CreateSpec>({
		description: d.prompt,
		...(reference
			? {
					reference: {
						base64: reference.base64,
						width: reference.width,
						height: reference.height
					}
				}
			: {}),
		name: d.name.trim() || t('creationSettings.character'),
		...(!d.name.trim() && { unnamed: true }),
		seed: d.seed ? Number(d.seed) : 0,
		size: d.body || 0,
		frame: frameSize,
		view: d.view,
		directions: facingOf(d),
		sideFacingAngle: sideFacingAngleOf(d),
		exactPrompt: true,
		...bodyTypeOf(d),
		...styleOf(d)
	});
	const minimumTier = $derived(createMinimumTier(creating?.spec ?? formSpec));
	const tierBlocked = $derived(
		tierDecision(app.balance, { required: minimumTier }).kind === 'required'
	);
	const est = $derived(estimate(creating?.spec ?? formSpec));
	const cost = $derived(
		est.gens === est.maxGens
			? message('generationDetails.gens', { value: formatNumber(est.gens) })
			: message('create.sheet.gensRange', {
					lo: formatNumber(est.gens),
					hi: formatNumber(est.maxGens)
				})
	);
	function connectEnhance(target: 'details' | 'prompt') {
		const draft = $state.snapshot(d);
		delete draft.enhanceOnConnect;
		formDrafts.character = draft;
		withKey(
			() => {
				formDrafts.character = { ...draft, enhanceOnConnect: target };
				ui.sheet = 'create';
			},
			0,
			generationPurchase(`${t('create.form.enhance')} · ${formSpec.name}`, 0.05)
		);
	}
	const running = $derived(!!creating && !creating.projectId && !creating.error);
	const stepIx = $derived(CREATE_STEPS.findIndex((s) => s.id === creating?.progress?.step));
	let result = $state.raw<Project | null>(null);
	let failedNotes = $state<string[]>([]);
	let warnings = $state<string[]>([]);
	const qualityNotes = $derived([...new Set([...failedNotes, ...warnings])]);
	$effect(() => {
		const id = creating?.projectId;
		let active = true;
		result = null;
		failedNotes = [];
		warnings = [];
		if (id)
			void loadProject(id).then(({ rec, project }) => {
				if (!active) return;
				result = project;
				const qa = rec.rigQa as { warnings?: string[]; clips?: Record<string, ClipQa> } | undefined;
				warnings = qa?.warnings ?? [];
				failedNotes = Object.entries(qa?.clips ?? {}).flatMap(([clip, qa]) =>
					[...qa.fails, ...(qa.warnings ?? [])].map((f) => `${clip}: ${f}`)
				);
			});
		return () => {
			active = false;
		};
	});
	// A stopped attempt shows what it already bought and only offers ways on that reuse it (or say what they cost).
	let paid = $state.raw<CreatePaidReview | null>(null);
	// Reading the paid results failed: the ways on stay one free Try again away instead of silently disappearing.
	let paidUnread = $state(false),
		paidReads = $state(0);
	$effect(() => {
		const spec = creating?.error && !creating.running ? $state.snapshot(creating.spec) : undefined;
		void paidReads;
		let active = true;
		paid = null;
		paidUnread = false;
		if (spec)
			void reviewCreateResults(spec)
				.then((review) => {
					if (active) paid = review ?? null;
				})
				.catch((error: unknown) => {
					console.error('create review', error);
					if (active) paidUnread = true;
				});
		return () => {
			active = false;
		};
	});
	$effect(() => {
		const ids = paid?.running;
		if (!ids?.length) return;
		let active = true;
		void Promise.allSettled(ids.map((id) => queue.settled(id))).then(() => {
			if (active) paidReads++;
		});
		return () => (active = false);
	});
	function choosePaid(option: CreatePaidOption) {
		if (!creating) return;
		const id = creating.id,
			spec = $state.snapshot(option.spec);
		const go = () => {
			if (creates.some((attempt) => attempt.id === id && attempt.error && !attempt.running))
				void startCreate(option.paid ? studioRetrySpec(spec) : spec, true, id);
		};
		if (option.paid)
			withKey(go, createMinimumTier(spec), generationPurchase(spec.name, option.gens));
		else go();
	}
	let frame = $state(0);
	$effect(() => {
		const timer = setInterval(() => frame++, 110);
		return () => clearInterval(timer);
	});
	const k = $derived(Math.max(1, Math.floor(ui.dpr * (ui.size === 'compact' ? 1.25 : 2))));

	/** Create from the form as it was submitted; the attempt keeps it for Edit setup. */
	function submit(spec: CreateSpec, draft: NonNullable<(typeof creates)[number]['draft']>) {
		formDrafts.character = undefined;
		sent = true;
		void startCreate(spec, true);
		const run = creates.find((attempt) => attempt.id === createPresentation.id);
		if (run) run.draft = draft;
	}
	function go() {
		if (
			createPresentation.id ||
			imageMissing ||
			errors.length ||
			enhancing ||
			referenceLoading ||
			tierBlocked
		)
			return;
		const spec = {
			...$state.snapshot(formSpec),
			seed: d.seed ? Number(d.seed) : freshSeed(),
			...(accepted.length ? { acceptedWarnings: [...accepted] } : {})
		};
		const draft = { setup: $state.snapshot(d), saved: savedCreatorDraft() };
		withKey(() => submit(spec, draft), createMinimumTier(spec), {
			name: spec.name,
			estimate: cost
		});
	}
	const gensRange = $derived(displayMessage(cost));
	async function open() {
		const id = creating?.projectId;
		if (!id) return;
		ui.sheet = null;
		await openProject(id);
		customize();
	}
</script>

<Sheet
	title={t('create.sheet.title')}
	onclose={() => (ui.sheet = null)}
	dirty={!creating && typed}
	exitNote={running ? 'sheet-exit-note' : undefined}
	className="character-sheet"
	screen
	wide
>
	{#snippet developer()}
		<ApiPeek
			targets={creating?.projectId
				? [
						{
							scope: 'character-create-result',
							label: t('create.sheet.resultLabel'),
							plan: creating.spec ? createPlan(creating.spec) : [],
							activityScope: creating.spec?.activityScope
						}
					]
				: creating
					? [
							{
								scope: 'character-create-progress',
								label: t('create.sheet.progressLabel'),
								plan: creating.spec ? createPlan(creating.spec) : [],
								activityScope: creating.spec?.activityScope
							},
							...(creating.error
								? [
										{
											scope: 'character-create-retry',
											label: t('create.sheet.retryLabel'),
											plan: creating.spec ? createPlan(creating.spec, true) : []
										}
									]
								: [])
						]
					: [
							{
								scope: 'character-create',
								label: t('create.sheet.create'),
								plan: createPlan(formSpec, !d.seed)
							},
							...enhanceTargets
						]}
		/>
	{/snippet}

	{#snippet heading()}{#if !creating}<label class="character-name-field"
				><span>{t('common.name')}</span><input
					class="bu-input input character-name"
					aria-label={t('common.name')}
					title={t('create.sheet.nameTitle')}
					bind:value={d.name}
					placeholder={t('common.name')}
					maxlength="80"
				/></label
			>{/if}{/snippet}
	{#if creating?.projectId}
		{@const name = result?.manifest.name ?? creating.spec.name}
		<div class="create-review">
			<h3>
				{t('create.sheet.ready', { name })}
			</h3>
			{#if result}
				<CharacterActions id={creating.projectId} {name} bind:this={characterActions} />
				{@const a =
					result.manifest.rig.animations.find((x) => x.id === 'walk') ??
					result.manifest.rig.animations[0]}
				<div class="review-grid">
					{#each result.manifest.rig.directions as d (d.id)}
						<figure tabindex="-1" {@attach contextMenu((source) => characterActions?.show(source))}>
							<Sprite
								img={composeCell(result, {}, a.id, d.id, a.frames[frame % a.frames.length].cell)}
								w={result.manifest.rig.cell.w}
								h={result.manifest.rig.cell.h}
								{k}
								checker
								label={t('create.sheet.resultFrame', {
									name,
									move: getLocale() === 'en' ? a.id : displayMove(a.id),
									direction: displayDirectionInSentence(d.id)
								})}
							/>{displayDirection(d.id)}
						</figure>
					{/each}
				</div>
			{/if}
			{#if qualityNotes.length}
				<details class="quality-notes small" open={failedNotes.length > 0}>
					<summary>{t('create.sheet.qualityNotes', { count: qualityNotes.length })}</summary>
					<ul class="reasons">
						{#each qualityNotes as w (w)}<li><TriangleAlert size={12} />{plain(w, t)}</li>{/each}
					</ul>
				</details>
			{/if}
		</div>
	{:else if creating}
		<div class="form">
			<div class="api-action">
				<p style="font-weight:600">{creating.spec?.name}</p>
			</div>
			{#if !creating.error}<ol class="steps-list">
					{#each CREATE_STEPS as s, i (s.id)}
						<li class:done={i < stepIx} class:now={i === stepIx}>
							{#if i < stepIx}<Check size={16} />{:else if i === stepIx && !creating.error}<Ring
									size={18}
								/>{:else}<span class="dot" aria-hidden="true"></span>{/if}
							{displayMessage(
								s.label
							)}{#if i === stepIx && creating.progress && creating.progress.total > 1}<span
									class="muted num small"
									>&nbsp;{creating.progress.done}/{creating.progress.total}</span
								>{/if}
						</li>
					{/each}
				</ol>{/if}
			{#if creating.views.length}
				<div class="review-grid">
					{#each creating.views as v (v.id)}<figure>
							<Sprite
								img={v.img}
								{k}
								checker
								label={t('create.sheet.standingFrame', {
									name: creating.spec?.name ?? '',
									direction: displayDirectionInSentence(v.id)
								})}
							/>{displayDirection(v.id)}
						</figure>{/each}
				</div>
			{/if}
			{#if creating.error}
				<ProblemNotice
					error={POLICY_TEXT.test(errorText(creating.error))
						? message('create.sheet.declined')
						: creating.error}
					report={{ area: 'New character', error: creating.error }}
				/>
				{#if paid}<PaidReview
						review={paid}
						name={creating.spec?.name ?? ''}
						busy={creating.running}
						onchoose={choosePaid}
					/>{:else if paidUnread}<p class="bu-notice" data-size="compact" data-tone="warning">
						{t('paidReview.loadFailed')}
					</p>
					<button
						class="bu-action"
						type="button"
						data-variant="quiet"
						data-trail="create.retryPaidRead"
						onclick={() => paidReads++}>{t('common.tryAgain')}</button
					>{/if}
			{:else}
				<p class="muted small">
					{t('create.sheet.time', { minutes: formatNumber(est.minutes) })}
				</p>
			{/if}
		</div>
	{:else}
		<TierNotice
			{minimumTier}
			recommendedTier={GENERATION_RECOMMENDATION.tier}
			feature={t('create.sheet.feature')}
			recommendation={GENERATION_RECOMMENDATION.reason}
		/>
		<CharacterForm
			bind:this={characterForm}
			bind:draft={d}
			bind:busy={enhancing}
			bind:referenceLoading
			onconnect={connectEnhance}
			{enhanceScope}
		/>
	{/if}

	{#snippet footer()}
		{#if creating?.projectId}
			<span class="foot-note">{t('create.sheet.saved')}</span>
			<button
				class="bu-action btn primary lg"
				data-variant="primary"
				data-trail="create.openCharacter"
				onclick={open}>{t('create.sheet.openCharacter')}</button
			>
		{:else if creating?.error}
			{#if showUsdFunding()}<span class="foot-note" id={fundingId}
					>{t('tierNotice.usdFunding')}</span
				>{/if}
			<div class="recovery-actions">
				<button
					class="bu-action btn plain"
					data-variant="quiet"
					disabled={creating.running}
					data-trail="create.discard"
					onclick={async () => {
						discardingAttempt = true;
						if (
							creating &&
							(await discardCreate(creating.id)) &&
							ui.sheet === 'create' &&
							!createPresentation.id
						)
							ui.sheet = null;
						discardingAttempt = false;
					}}>{t('common.discard')}</button
				>
				<div class="recovery-options">
					<button
						class="bu-action btn"
						data-variant="outline"
						disabled={creating.running}
						data-trail="create.editSetup"
						onclick={() => void editSetup()}>{t('create.sheet.editSetup')}</button
					>
					<span class="api-action"
						><button
							class="bu-action btn primary"
							data-variant="primary"
							disabled={creating.running}
							data-trail="create.generateAgain"
							aria-describedby={showUsdFunding() ? `${costId} ${fundingId}` : costId}
							onclick={() => {
								if (!creating) return;
								const id = creating.id;
								const spec = createRetrySpec($state.snapshot(creating.spec));
								withKey(
									() => {
										if (
											creates.some(
												(attempt) => attempt.id === id && attempt.error && !attempt.running
											)
										)
											void startCreate(spec, true, id);
									},
									createMinimumTier(spec),
									{
										name: spec.name,
										estimate: cost
									}
								);
							}}
							>{t('common.generateAgain')}
							<span class="cost" aria-hidden="true">~{gensRange}</span></button
						></span
					>
					<span id={costId} hidden>{t('create.sheet.estimated', { gens: gensRange })}</span>
				</div>
			</div>
			<!-- new seed: the same one re-reads the cached (bad) results (R6 P2-7) -->
		{:else if running}
			<span class="foot-note" id="sheet-exit-note"
				>{t('create.sheet.estimated', { gens: gensRange })} · {t('common.keepsRunning')}</span
			>
		{:else}
			{#if blocker}<span class="foot-note create-blocker" id={blockerId} aria-live="polite"
					>{blocker}</span
				>{/if}
			{#if !blocker && showUsdFunding()}<span class="foot-note" id={fundingId}
					>{t('tierNotice.usdFunding')}</span
				>{/if}
			{#if imageMissing}<button
					class="bu-action btn"
					data-variant="outline"
					disabled={enhancing || referenceLoading}
					data-trail="create.addMissingReference"
					onclick={() => characterForm?.addReference()}>{t('referenceField.addImage')}</button
				><button
					class="bu-action btn plain"
					data-variant="quiet"
					disabled={enhancing || referenceLoading}
					data-trail="create.continueWithoutReference"
					onclick={(event) => {
						d.referenceMissing = undefined;
						// Not Create, which a held Enter would press. A tap (detail is 0 for keys) leaves the form where it is.
						characterForm?.focusReference({ preventScroll: event.detail > 0 });
					}}>{t('create.form.reference.continueWithout')}</button
				>{/if}
			<!-- The tooltip sits outside the button: a disabled button swallows hovers in Chromium. -->
			<span class="api-action" title={t('create.sheet.costTitle')}
				><button
					class="bu-action btn primary lg"
					data-variant="primary"
					aria-describedby={blocker
						? `${blockerId} ${costId}`
						: showUsdFunding()
							? `${costId} ${fundingId}`
							: costId}
					disabled={imageMissing || !!errors.length || enhancing || referenceLoading || tierBlocked}
					data-trail="create.generate"
					onclick={go}
					>{accepted.length ? t('create.sheet.createAnyway') : t('create.sheet.create')}
					<span class="cost" aria-hidden="true">~{gensRange}</span></button
				><span id={costId} hidden>{t('create.sheet.estimated', { gens: gensRange })}</span></span
			>
		{/if}
	{/snippet}
</Sheet>

{#if replacing}
	<ConfirmDialog
		title={t('create.sheet.replaceDraft.title')}
		action={t('create.sheet.replaceDraft.action')}
		problem={replacing.newer ? t('create.sheet.replaceDraft.newer') : ''}
		onconfirm={() => void editSetup()}
		oncancel={() => (replacing = undefined)}
	>
		<p>{t('create.sheet.replaceDraft.body')}</p>
	</ConfirmDialog>
{/if}

<style>
	.quality-notes {
		width: 100%;
		text-align: left;
		color: var(--text-2);
	}
	summary {
		cursor: pointer;
		padding-block: 8px;
	}
	.reasons {
		padding-top: 4px;
	}
</style>
