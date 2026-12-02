<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import Sheet from './Sheet.svelte';
	import { customize } from './experience/state.svelte.ts';
	import { default as ApiPeek } from './ApiPeek.svelte';
	import { setupPeekPlan } from './apiPlans.ts';
	import Sprite from './Sprite.svelte';
	import { formDrafts } from './formDrafts.ts';
	import { setupPlan, setupStandingChoices, rigReady, type SetupPlan } from '../lib/rig/setup.ts';
	import * as db from '../lib/store/db.ts';
	import type { StoredProject } from '../lib/store/project.ts';
	import { DEFAULT_MOVE } from '../lib/rig/rig.ts';
	import {
		SETUP_STEPS,
		setupGens,
		setupInputs,
		setupRecoveryChoices,
		setupRegistrationStuck,
		setupResumeGens
	} from './setup.ts';
	import { app } from '../lib/app.svelte.ts';
	import { freshSeed } from './characterConfig.ts';
	import {
		ui,
		doc,
		store,
		settingUp,
		moving,
		creates,
		generationPurchase,
		toast,
		startSetup,
		dismissSetup,
		saveDescription,
		withKey,
		duringCharacterEdit,
		openProject,
		pixelLabLinkBlocked,
		openFrames
	} from './state.svelte.ts';
	import { Check, Copy, ExternalLink, Eye, EyeOff, TriangleAlert } from './icons.ts';
	import { displayMove } from './displayMove.ts';
	import { displayDirection } from './displayDirection.ts';
	import { formatList } from './displayDirectionProblem.ts';
	import { moveName, setupWarningNote } from './model.ts';
	import { displayError, displayMessage, errorMessage } from '../lib/i18n.ts';
	import { errorKey, errorTranslation, LocalizedError, type Message } from '../lib/message.ts';
	import { displayNestedMessage } from './nestedMessage.ts';
	import { formatNumber, getLocale, t } from 'svelte-whisper';
	import ProblemNotice from './ProblemNotice.svelte';
	import { cameraMessage } from '../lib/store/generation.ts';
	import { characterLooks } from './appearanceDescription.ts';
	import { isCharacterId, pixelLabCharacterPage } from '../lib/pixellab/library.ts';
	import { linkPixelLabCharacter } from './pixelLabCharacterLink.ts';
	const m = $derived(store.project?.manifest);
	const camera = $derived(
		m?.rig.view && getLocale() !== 'en' ? cameraMessage(m.rig.view) : undefined
	);
	const moveRefs = $derived(m?.rig.animations ?? []);
	let rec = $state.raw<StoredProject | null>(null),
		plan = $state.raw<SetupPlan | null>(null);
	const draft = formDrafts.setup?.projectId === doc.id ? formDrafts.setup : undefined;
	const linkFromMove = formDrafts.setupLinkFromMove === doc.id;
	if (linkFromMove) delete formDrafts.setupLinkFromMove;
	const linkId = $props.id();
	let linkOpen = $state(linkFromMove);
	const linkPage = $derived(linkFromMove || linkOpen);
	let linkInput = $state<HTMLInputElement>();
	let linkTrigger = $state<HTMLButtonElement>();
	let linkValue = $state('');
	let linkBusy = $state(false);
	let linkSaved = $state(false);
	let linkError = $state('');
	let showLinkedId = $state(false);
	const linkLifetime = new AbortController();
	onDestroy(() => linkLifetime.abort());
	const linkedId = $derived(rec?.character?.id || undefined);
	const linkBlock = $derived(pixelLabLinkBlocked(doc.id));
	$effect(() => {
		if (linkInput && matchMedia('(pointer: fine)').matches) linkInput.focus();
	});

	function returnToMove() {
		if (formDrafts.move?.projectId === doc.id) formDrafts.move.reopen = true;
		ui.sheet = 'move';
	}

	function openLink() {
		showLinkedId = false;
		linkSaved = false;
		linkOpen = true;
	}

	async function copyLinkedId() {
		if (!linkedId || !showLinkedId) return;
		try {
			await navigator.clipboard.writeText(linkedId);
			toast(t('developer.idCopied'));
		} catch {
			toast(t('developer.idCopyFailed'), { tone: 'warning' });
		}
	}

	function closeLink() {
		if (linkFromMove) {
			returnToMove();
			return;
		}
		linkOpen = false;
		linkError = '';
		linkValue = '';
		void tick().then(() => linkTrigger?.focus());
	}

	async function saveLink() {
		const projectId = doc.id;
		const project = store.project;
		if (!rec || !project || linkBusy || submitting || !linkValue.trim()) return;
		linkError = '';
		linkSaved = false;
		linkBusy = true;
		try {
			await duringCharacterEdit(async () => {
				await linkPixelLabCharacter(projectId, project, linkValue, {
					expectedId: linkedId,
					signal: linkLifetime.signal,
					assertAvailable: () => {
						const block = pixelLabLinkBlocked(projectId);
						if (block) throw block;
					}
				});
				if (doc.id === projectId) await openProject(projectId, { quiet: true });
			});
			linkOpen = false;
			linkValue = '';
			linkSaved = true;
			if (!linkFromMove) void tick().then(() => linkTrigger?.focus());
		} catch (error) {
			if (!linkLifetime.signal.aborted) linkError = displayError(error);
		} finally {
			linkBusy = false;
		}
	}
	let error = $state.raw<Message | string>(''),
		looks = $state(
			draft?.looks ?? store.project?.manifest.items.find((i) => i.slot === 'body')?.prompt ?? ''
		),
		restAnim = $state(draft?.restAnim ?? ''),
		// The description new moves send: shown once loaded unless a draft or typing already set the field.
		saved = $state<string | undefined>(),
		typed = !!draft,
		saving = $state(false),
		savedNote = $state(false),
		gens = $state<number | undefined>(),
		quoteError = $state.raw<Message | string>('');
	const mine = $derived(settingUp.spec?.projectId === doc.id);
	const active = $derived(mine && !settingUp.done && !settingUp.error);
	const busyElsewhere = $derived(
		(!!settingUp.spec && !settingUp.done && !mine) ||
			(!!moving.spec && !moving.done && (!moving.error || moving.projectId === doc.id)) ||
			creates.some((run) => !run.projectId)
	);
	const ready = $derived(rigReady(rec));
	// A registration that finished without a usable character replays as such: only a new seed (0.25 gen) can change it.
	let retrySeed = $state<number>();
	// Resuming reuses every completed request; this is what it still buys, shown on the button before it is pressed.
	let resumeGens = $state<number | null>(null);
	// When the price cannot be worked out, its reason is shown and Resume is not the leading choice.
	let resumePriceError = $state<Message | string>('');
	const blockedByCheck = $derived(
		typeof resumePriceError !== 'string' && resumePriceError.key === 'setup.errors.checkStopped'
	);
	$effect(() => {
		const spec = mine && settingUp.error ? $state.snapshot(settingUp.spec) : null;
		let current = true;
		retrySeed = undefined;
		resumeGens = null;
		resumePriceError = '';
		if (spec && errorKey(settingUp.error) !== 'setup.errors.jointsMissing') {
			void setupRegistrationStuck(spec)
				.then(async (stuck) => {
					const seed = stuck ? freshSeed() : spec.seed;
					const value = await setupResumeGens({ ...spec, seed });
					if (current) {
						retrySeed = seed;
						resumeGens = value;
					}
				})
				.catch((failure: unknown) => {
					if (current) resumePriceError = errorMessage(failure);
				});
		}
		return () => {
			current = false;
		};
	});
	$effect(() => {
		const current = plan;
		let stale = false;
		gens = undefined;
		quoteError = '';
		if (current)
			void setupGens(current).then(
				(value) => {
					if (!stale) gens = value;
				},
				(failure: unknown) => {
					if (!stale) quoteError = errorMessage(failure);
				}
			);
		return () => {
			stale = true;
		};
	});
	const looksChanged = $derived(ready && !!looks.trim() && looks.trim() !== saved?.trim());
	async function save() {
		if (!looksChanged || saving) return;
		saving = true;
		error = '';
		try {
			await saveDescription(doc.id, looks);
			saved = looks.trim();
			savedNote = true;
		} catch (e) {
			console.error('save description', e);
			error = errorMessage(e);
		} finally {
			saving = false;
		}
	}
	const step = $derived(SETUP_STEPS.findIndex((s) => s.id === settingUp.progress?.step));
	const preview = $derived(plan?.rest.south ?? (plan && Object.values(plan.rest)[0]) ?? null);
	const references = $derived(store.project && setupStandingChoices(store.project));
	let failedReference = $state(draft?.failedReference);
	const alternateChoices = $derived(
		references?.choices.filter(({ id }) => !failedReference || recoveryAlternates.includes(id)) ??
			[]
	);
	const chooseStanding = $derived(
		(!!failedReference || !references?.canonical) && !!alternateChoices.length && !plan?.reconnect
	);
	const jointFailure = $derived(errorKey(settingUp.error) === 'setup.errors.jointsMissing');
	const failedHashes = $derived.by(() => {
		const vars = errorTranslation(settingUp.error)?.vars;
		return vars && 'hashes' in vars && Array.isArray(vars.hashes)
			? vars.hashes.filter((hash): hash is string => typeof hash === 'string')
			: [];
	});
	const unboundStanding = $derived.by(() => {
		const layer = m?.items.find((item) => item.id === m.rig.baseItem)?.layers[0];
		return m?.rig.directions.some(({ id, mirrorOf }) => {
			const original = m?.rig.rest?.[id]?.image;
			return (
				!mirrorOf &&
				original &&
				failedHashes.includes(original) &&
				layer?.cells?.[DEFAULT_MOVE]?.[id]?.[0] !== original
			);
		});
	});
	let recoveryChoices = $state.raw<string[]>([]);
	$effect(() => {
		const p = store.project,
			failed = settingUp.spec,
			hashes = failedHashes;
		const choices =
			references?.choices.map(({ id }) => id).filter((id) => id !== failed?.restAnim) ?? [];
		let current = true;
		recoveryChoices = [];
		if (mine && jointFailure && p && references?.needsReference && hashes.length) {
			void setupRecoveryChoices(p, choices, hashes).then(
				(valid) => {
					if (current) recoveryChoices = valid;
				},
				(failure: unknown) => console.error('standing recovery', failure)
			);
		}
		return () => {
			current = false;
		};
	});
	let recoveryAlternates = $state.raw<string[]>(draft?.recoveryAlternates ?? []);
	function runSetup(
		spec: Parameters<typeof startSetup>[0],
		price: number,
		retryOf?: typeof settingUp.spec
	) {
		const checkingAfterConnect = !app.key || app.keyRejected;
		const approved = { ...spec, approvedGens: price };
		const proceed = async () => {
			if (doc.id !== spec.projectId || (retryOf && settingUp.spec !== retryOf)) return;
			const returnTo = ui.sheet;
			if (checkingAfterConnect) {
				const fresh = await setupResumeGens(approved);
				if (
					ui.sheet !== returnTo ||
					doc.id !== spec.projectId ||
					(retryOf && settingUp.spec !== retryOf)
				)
					return;
				if (fresh !== price)
					throw new LocalizedError(
						'The setup price changed. Review the new estimate before continuing.',
						'setup.errors.priceChanged'
					);
			}
			const previous = settingUp.spec;
			void startSetup(approved, true, retryOf ?? undefined);
			if (settingUp.spec !== previous) formDrafts.setup = undefined;
			ui.sheet = 'setup';
		};
		withKey(
			() =>
				void proceed().catch((error: unknown) => {
					if (doc.id === spec.projectId) {
						ui.sheet = 'setup';
						toast(errorMessage(error), { tone: 'warning', error });
					}
				}),
			0,
			generationPurchase(`${m?.name ?? ''} · ${displayMove(spec.restAnim, moveRefs)}`, price)
		);
	}
	$effect(() => {
		const p = store.project,
			selected = references?.canonical && !failedReference ? '' : restAnim,
			id = doc.id;
		let stale = false;
		plan = null;
		error = '';
		void db
			.get<StoredProject>('projects', id)
			.then((r) => {
				if (stale) return;
				rec = r ?? null;
				saved = r?.character?.looks;
				if (!typed && r) looks = characterLooks(r) ?? '';
				if (failedReference && !selected) return null;
				// A rig that already holds its poses is only connected again (savedSetupPlan).
				return p
					? setupPlan(
							p,
							selected || undefined,
							(move) => moveName(move, p.manifest.rig.animations),
							rigReady(r, false)
						)
					: null;
			})
			.then(
				(next) => {
					if (!stale && next) {
						plan = next;
						error = '';
					}
				},
				(e: unknown) => {
					if (!stale) {
						plan = null;
						error = errorMessage(e);
					}
				}
			);
		return () => {
			stale = true;
		};
	});
	let submitting = $state(false);
	async function go() {
		if (!m || !plan || !looks.trim() || linkBusy || submitting || gens === undefined) return;
		const price = gens;
		const reviewed = plan;
		const spec = {
			projectId: doc.id,
			baseHash: m.rig.baseHash,
			restAnim: plan.restAnim,
			looks: looks.trim(),
			looksBaseline: rec?.character?.looks ?? null,
			seed: 1 + Math.floor(Math.random() * 2_000_000)
		};
		submitting = true;
		try {
			const inputs = await setupInputs(reviewed);
			if (
				plan !== reviewed ||
				spec.projectId !== doc.id ||
				ui.sheet !== 'setup' ||
				spec.looks !== looks.trim()
			)
				return;
			formDrafts.setup = {
				projectId: doc.id,
				looks,
				restAnim,
				failedReference,
				recoveryAlternates
			};
			runSetup({ ...spec, inputs }, price);
		} catch (failure) {
			error = errorMessage(failure);
		} finally {
			submitting = false;
		}
	}
</script>

<Sheet
	title={t(linkPage ? 'setup.pixelLabLink' : 'setup.title')}
	back={linkPage ? closeLink : undefined}
	backTo={linkPage ? t(linkFromMove ? 'moves.add' : 'setup.title') : undefined}
	locked={linkBusy}
	exitNote={active ? 'sheet-exit-note' : undefined}
	onclose={() => (ui.sheet = null)}
>
	{#snippet developer()}
		{#if !linkPage}<ApiPeek
				targets={mine && settingUp.spec
					? [
							{
								scope: 'character-setup-progress',
								label: t('setup.currentRigSetup'),
								plan: setupPeekPlan(plan, settingUp.spec.looks),
								activityScope: settingUp.spec.activityScope
							},
							...(settingUp.error && !settingUp.done
								? [
										{
											scope: 'character-setup-resume',
											label: t('setup.resumeRigSetup'),
											plan: setupPeekPlan(plan, settingUp.spec?.looks ?? looks),
											activityScope: settingUp.spec?.activityScope
										}
									]
								: [])
						]
					: active
						? []
						: [
								{
									scope: 'character-setup',
									label: t('setup.setUpRig'),
									plan: setupPeekPlan(plan, looks)
								}
							]}
			/>{/if}
	{/snippet}
	{#if linkPage}
		<div class="link-editor">
			<div class="character-reference">
				{#if preview}<Sprite img={preview} k={2} limit={68} label={t('setup.previewLabel')} />{/if}
				<div>
					<p class="label">{m?.name}</p>
					{@render linkStatus()}
					{@render viewLinkedCharacter()}
				</div>
			</div>
			{#if linkSaved}<p class="bu-notice" data-size="compact" data-tone="success" role="status">
					<Check size={16} />{t('setup.pixelLabLinkSaved')}
				</p>{/if}
			{#if rec && linkOpen}
				<form
					id={linkId}
					class="link-editor"
					aria-busy={linkBusy}
					onsubmit={(event) => {
						event.preventDefault();
						void saveLink();
					}}
				>
					<label class="field" for={`${linkId}-input`}>
						<span class="label">{t('moveSheet.templateLinkInput')}</span>
						<input
							class="bu-input input"
							id={`${linkId}-input`}
							bind:this={linkInput}
							bind:value={linkValue}
							readonly={linkBusy}
							aria-describedby={`${linkId}-help`}
							spellcheck="false"
							autocomplete="off"
						/>
					</label>
					<p class="muted small" id={`${linkId}-help`}>{t('setup.pixelLabLinkHelp')}</p>
					{#if linkError || linkBlock}<p
							class="bu-notice"
							data-size="compact"
							data-tone="warning"
							role="alert"
						>
							{linkError || displayError(linkBlock)}
						</p>{/if}
				</form>
			{/if}
		</div>
	{:else if mine && settingUp.spec}
		{#if settingUp.done}<p class="bu-notice" data-size="compact" data-tone="success">
				<Check size={16} />{t('setup.ready')}
			</p>
		{:else}
			<ol class="steps-list">
				{#each SETUP_STEPS as s, i (s.id)}<li
						class:done={i < step}
						class:now={i === step}
						aria-current={i === step ? 'step' : undefined}
					>
						{#if i < step}<Check size={16} />{:else if i === step && !settingUp.error}<span
								class="bu-ring ring spin"
								aria-hidden="true"
							></span>{:else}<span class="dot" aria-hidden="true"></span>{/if}{displayMessage(
							s.label
						)}{#if i === step && settingUp.progress}<span class="small faint"
								>{settingUp.progress.done}/{settingUp.progress.total}</span
							>{/if}
					</li>{/each}
			</ol>
		{/if}
		{#if settingUp.error}<ProblemNotice
				error={settingUp.error}
				kind={jointFailure ? 'stated' : undefined}
				report={{ area: 'Rig setup' }}
			/>{/if}
		{#if jointFailure && unboundStanding}<p class="muted small">
				{t('setup.errors.importStanding')}
			</p>{/if}
		{#each settingUp.warnings as warning (warning)}<p
				class="bu-notice"
				data-size="compact"
				data-tone="warning"
			>
				<TriangleAlert size={14} /><span
					>{setupWarningNote(warning, t, displayDirection, (move) =>
						displayMove(move, moveRefs)
					)}</span
				>
			</p>{/each}
	{:else}
		{#if ready}<p class="bu-notice" data-size="compact" data-tone="success">
				<Check size={16} />{t('setup.alreadyRigged')}
			</p>{/if}
		{#if !plan?.reconnect}<p class="muted">{t('setup.intro')}</p>{/if}
		{#if preview && !chooseStanding}<div class="character-reference">
				<Sprite img={preview} k={2} limit={68} label={t('setup.previewLabel')} />
				<div>
					<p class="label">{t('setup.standingReference')}</p>
					<p class="muted small">{t('setup.standingHelp')}</p>
				</div>
			</div>{/if}
		{#if chooseStanding}<label class="field"
				><span class="label">{t('setup.standingReference')}</span><select
					class="bu-input input"
					value={restAnim}
					onchange={(event) => {
						plan = null;
						restAnim = event.currentTarget.value;
					}}
					><option value="" disabled>{t('setup.errors.chooseReference')}</option
					>{#each alternateChoices as a (a.id)}<option value={a.id}
							>{displayMove(a.id, moveRefs)}</option
						>{/each}</select
				><span class="faint small">{t('setup.chooseRest')}</span></label
			>{/if}
		{#if chooseStanding && plan}
			<div class="setup-reference-views">
				{#each m?.rig.directions ?? [] as { id } (id)}
					{@const image = plan.rest[id]}
					{#if image}<Sprite img={image} k={2} limit={64} label={displayDirection(id)} />{/if}
				{/each}
			</div>
		{/if}
		{#if plan || !error}<label class="field"
				><span class="label">{t('setup.appearance')}</span><textarea
					class="bu-input input"
					rows="3"
					maxlength="2000"
					bind:value={looks}
					oninput={() => {
						typed = true;
						savedNote = false;
					}}
					placeholder={t('setup.appearancePlaceholder')}></textarea><span class="faint small"
					>{t(ready ? 'setup.appearanceSaveHelp' : 'setup.appearanceHelp')}</span
				></label
			>
		{/if}
		{#if ready}<button
				class="bu-action setup-field-action"
				type="button"
				data-variant="outline"
				disabled={!looksChanged || saving}
				data-trail="setup.saveDescription"
				onclick={save}>{t('setup.saveDescription')}</button
			>{/if}
		{#if savedNote}<p class="bu-notice" data-size="compact" data-tone="success" role="status">
				<Check size={16} />{t('setup.descriptionSaved')}
			</p>{/if}
		{#if plan?.skipped.length}<p class="bu-notice" data-size="compact" data-tone="warning">
				<TriangleAlert size={14} /><span
					>{t('setup.willSkip', {
						moves: formatList(plan.skipped.map((move) => displayMove(move, moveRefs)))
					})}</span
				>
			</p>{/if}
		{#if rec}
			<section class="pixel-lab-link" aria-labelledby={`${linkId}-heading`}>
				<div>
					<h3 id={`${linkId}-heading`} class="label">{t('setup.pixelLabLink')}</h3>
					{@render linkStatus()}
				</div>
				{#if linkedId}
					<div class="linked-id-field">
						<input
							class="bu-input input"
							type={showLinkedId ? 'text' : 'password'}
							aria-label={t('setup.pixelLabCharacterId')}
							value={linkedId}
							autocomplete="off"
							spellcheck="false"
							readonly
						/>
						<button
							class="bu-action"
							type="button"
							data-variant="quiet"
							aria-label={t(
								showLinkedId ? 'setup.hidePixelLabCharacterId' : 'setup.showPixelLabCharacterId'
							)}
							onclick={() => (showLinkedId = !showLinkedId)}
						>
							{#if showLinkedId}<EyeOff size={16} aria-hidden="true" />{:else}<Eye
									size={16}
									aria-hidden="true"
								/>{/if}
						</button>
						<button
							class="bu-action"
							type="button"
							data-variant="quiet"
							aria-label={t('developer.copyId')}
							disabled={!showLinkedId}
							onclick={copyLinkedId}><Copy size={16} aria-hidden="true" /></button
						>
					</div>
				{/if}
				<div class="pixel-lab-link-actions">
					{@render viewLinkedCharacter()}
					<button
						bind:this={linkTrigger}
						class="bu-action"
						type="button"
						data-variant="outline"
						onclick={openLink}
						>{t(linkedId ? 'setup.replacePixelLabLink' : 'moveSheet.templateLink')}</button
					>
				</div>
				{#if linkSaved}<p class="bu-notice" data-size="compact" data-tone="success" role="status">
						<Check size={16} />{t('setup.pixelLabLinkSaved')}
					</p>{/if}
			</section>
		{/if}
		{#if plan}
			<details>
				<summary>{t('common.details')}</summary>
				{#if !plan.reconnect}<p class="muted small">
						{t('setup.estimate', { frames: formatNumber(plan.frames.size) })}
					</p>{/if}
				<p class="muted small">
					{m?.rig.view
						? t('setup.cameraSaved', { view: camera ? displayMessage(camera) : m.rig.view })
						: t('setup.cameraDefault')}
				</p>
				{#each plan.warnings as warning (warning)}<p
						class="bu-notice"
						data-size="compact"
						data-tone="warning"
					>
						<TriangleAlert size={14} /><span
							>{setupWarningNote(warning, t, displayDirection, (move) =>
								displayMove(move, moveRefs)
							)}</span
						>
					</p>{/each}
			</details>
		{/if}
		{#if error && !(chooseStanding && typeof error !== 'string' && error.key === 'setup.errors.chooseReference')}<p
				class="bu-notice"
				data-size="compact"
				data-tone="warning"
				role="alert"
			>
				<TriangleAlert size={16} /><span>{displayNestedMessage(error)}</span>
			</p>{/if}
		{#if quoteError}<ProblemNotice error={quoteError} />{/if}
		{#if busyElsewhere}<p class="bu-notice" data-size="compact" data-tone="neutral">
				{t('setup.busyElsewhere')}
			</p>{/if}
	{/if}
	{#if active}<p class="muted small" id="sheet-exit-note">{t('setup.keepWorking')}</p>{/if}
	{#snippet footer()}
		{#if linkPage}
			{#if rec && linkOpen}
				<button
					class="bu-action btn primary"
					type="submit"
					data-variant="primary"
					form={linkId}
					disabled={linkBusy || submitting || !!linkBlock || !linkValue.trim()}
					>{t(
						linkBusy
							? 'moveSheet.templateChecking'
							: linkedId
								? 'setup.replacePixelLabLink'
								: 'moveSheet.templateLink'
					)}
					{#if !linkBusy}<span class="cost">{t('common.free')}</span>{/if}</button
				>
			{:else if linkFromMove && linkSaved}
				<button
					class="bu-action btn primary"
					type="button"
					data-variant="primary"
					onclick={returnToMove}>{t('common.done')}</button
				>
			{/if}
		{:else if mine && settingUp.done}<button
				class="bu-action btn primary"
				data-variant="primary"
				data-trail="setup.startDressing"
				onclick={async () => {
					if (!(await dismissSetup())) return;
					customize();
					ui.sheet = null;
				}}>{t('create.sheet.startDressing')}</button
			>
		{:else if mine && settingUp.error}
			{#if resumePriceError && errorKey(settingUp.error) !== 'setup.errors.checkStopped'}<p
					class="bu-notice"
					data-size="compact"
					data-tone="warning"
					role="status"
				>
					{blockedByCheck
						? displayMessage(resumePriceError)
						: t('setup.resumePriceUnknown', { reason: displayMessage(resumePriceError) })}
				</p>{/if}
			<div class="recovery-actions">
				<button
					class="bu-action btn plain"
					data-variant="quiet"
					data-trail="setup.discard"
					onclick={async () => {
						if ((await dismissSetup()) && ui.sheet === 'setup') ui.sheet = null;
					}}>{t('common.discard')}</button
				>
				<div class="recovery-options">
					{#if recoveryChoices.length}<button
							class="bu-action btn"
							data-variant="outline"
							onclick={async () => {
								const failed = settingUp.spec;
								const choices = recoveryChoices;
								if (!failed || !(await dismissSetup())) return;
								recoveryAlternates = choices;
								plan = null;
								restAnim = '';
								failedReference = failed.restAnim;
								looks = failed.looks;
								typed = true;
							}}>{t('setup.changeStanding')}</button
						>{/if}
					{#if jointFailure && !unboundStanding}
						<button
							class="bu-action btn"
							data-variant="outline"
							onclick={async () => {
								const bound = Object.values(m?.rig.rest ?? {}).some(
									(view) => view && failedHashes.includes(view.image)
								);
								const anim = bound ? DEFAULT_MOVE : settingUp.spec?.restAnim;
								if (await dismissSetup()) openFrames('', anim);
							}}>{t('fixFrames.title')}</button
						>
					{:else if blockedByCheck}
						<button
							class="bu-action btn"
							data-variant="outline"
							onclick={() => (ui.sheet = 'activity')}>{t('activity.title')}</button
						>
					{:else if !jointFailure}
						<button
							class="bu-action btn primary"
							data-variant="primary"
							data-trail="setup.retry"
							disabled={resumeGens === null || retrySeed === undefined}
							onclick={() => {
								if (settingUp.spec && resumeGens !== null && retrySeed !== undefined)
									runSetup(
										{ ...$state.snapshot(settingUp.spec), seed: retrySeed },
										resumeGens,
										settingUp.spec
									);
							}}
						>
							{t(
								retrySeed !== undefined && retrySeed !== settingUp.spec?.seed
									? 'setup.newRegistration'
									: 'setup.resume'
							)}
							{#if resumeGens !== null}<span class="cost"
									>{t('moves.estimate', { gens: formatNumber(resumeGens) })}</span
								>{/if}
						</button>
					{/if}
				</div>
			</div>
		{:else if !active}<span class="foot-note">{t('setup.pixelsUnchanged')}</span><span
				class="api-action"
				><button
					class="bu-action btn primary"
					data-variant="primary"
					disabled={!plan ||
						gens === undefined ||
						!looks.trim() ||
						busyElsewhere ||
						submitting ||
						linkBusy}
					data-trail="setup.start"
					onclick={go}
					>{t(plan?.reconnect ? 'setup.reconnect' : 'setup.setUpRig')}
					<span class="cost"
						>{t('moves.estimate', {
							gens: gens !== undefined ? formatNumber(gens, { maximumFractionDigits: 2 }) : '–'
						})}</span
					></button
				></span
			>{/if}
	{/snippet}
</Sheet>

{#snippet linkStatus()}
	<p class="muted small">{t(linkedId ? 'setup.pixelLabLinked' : 'setup.pixelLabUnlinked')}</p>
{/snippet}

{#snippet viewLinkedCharacter()}
	{#if linkedId && isCharacterId(linkedId)}
		<a
			class="bu-action view-linked-character"
			data-variant="outline"
			href={pixelLabCharacterPage(linkedId)}
			target="_blank"
			rel="noopener noreferrer"
		>
			{t('setup.viewPixelLabCharacter')}<ExternalLink size={13} aria-hidden="true" />
		</a>
	{/if}
{/snippet}

<style>
	.link-editor,
	.pixel-lab-link {
		display: grid;
		gap: 8px;
	}
	.link-editor > .character-reference {
		margin-block-end: 8px;
	}
	.pixel-lab-link {
		border-block-start: 1px solid var(--line);
		padding-block-start: 12px;
	}
	.pixel-lab-link-actions {
		display: flex;
		justify-content: flex-end;
		flex-wrap: wrap;
		gap: 8px;
	}
	.linked-id-field {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 44px 44px;
		gap: 4px;
	}
	.linked-id-field input {
		min-inline-size: 0;
	}
	.linked-id-field .bu-action {
		padding-inline: 0;
	}
	.pixel-lab-link h3,
	.pixel-lab-link p,
	.link-editor p,
	.character-reference p {
		margin: 0;
	}
	.pixel-lab-link .bu-action,
	.setup-field-action {
		min-block-size: 44px;
	}
	.setup-field-action {
		justify-self: start;
	}
	.view-linked-character {
		gap: 5px;
		justify-self: start;
		min-block-size: 44px;
		max-inline-size: 100%;
		text-decoration: none;
	}
	.setup-reference-views {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px;
	}
	.character-reference {
		display: flex;
		align-items: center;
		gap: 16px;
		min-inline-size: 0;
		overflow-wrap: anywhere;
	}
	.character-reference > div {
		display: grid;
		gap: 4px;
	}
</style>
