<script lang="ts">
	import { Ring } from '@shilo/bronze-ui/svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { outfitOnlyItem } from '../lib/equipment/outfit-items.ts';
	import { onMount, untrack } from 'svelte';
	import {
		activityStopError,
		otherQueueTab,
		ownerGuidance,
		ownerTabTitle
	} from './tabGuidance.svelte.ts';
	import RichMessage from './RichMessage.svelte';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { closeSettingsActivity, settingsNavigation } from './settingsNavigation.svelte.ts';
	import { openerLabel } from './openerLabel.ts';
	import Sheet from './Sheet.svelte';
	import { isDesktop } from '../lib/renderer.ts';
	import PixelLabUsage from './PixelLabUsage.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import { default as ApiPeek } from './ApiPeek.svelte';
	import { balancePlan, cancelPlan, queuedPlan } from './apiPlans.ts';
	import { live, queue, type JobRec } from '../lib/pixellab/queue.ts';
	import * as db from '../lib/store/db.ts';
	import { savedGenerationReviews } from '../lib/store/local-work.ts';
	import { jobLabel as nice, jobModelLabel, jobStateText as stateText } from './activityLabels.ts';
	import { app, refreshBalance } from '../lib/app.svelte.ts';
	import { localizedPlanRestriction, planMayExplain, requestTier } from '../lib/pixellab/plans.ts';
	import { displayError, displayMessage } from '../lib/i18n.ts';
	import { queueErrorMessage } from './generationStatus.ts';
	import { usdText } from './displayCost.ts';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import ProblemNotice from './ProblemNotice.svelte';
	import { jobProblem } from './report.svelte.ts';
	import { paidRetryLeads, recordProblemKind } from './problemSummary.ts';
	import { displayMoveJob, HEALTH_LABEL, healthOf } from './model.ts';
	import { displayDirection } from './displayDirection.ts';
	import type { MoveSpec } from './create.ts';
	import { appearanceStatus } from './appearanceStatus.ts';
	import {
		openStateReview,
		refreshStateAttempts,
		stateProgress,
		stateStatusText
	} from './stateJobs.svelte.ts';
	import {
		ui,
		doc,
		savedMoveName,
		store,
		creates,
		reviewFailedCreate,
		moving,
		settingUp,
		dismissSetup,
		gens,
		openDraft,
		openAppearance,
		openProject,
		cleanUp,
		toast,
		openMoveReview,
		openItemReview,
		isDemo,
		pendingMoves
	} from './state.svelte.ts';
	async function clear() {
		let n: Awaited<ReturnType<typeof cleanUp>>;
		try {
			n = await cleanUp();
		} catch (e) {
			console.error('clear finished', e);
			toast(message('activity.clearFailed', { error: displayError(e) }), {
				tone: 'danger',
				error: e
			});
			return;
		}
		toast(
			n.blobs
				? t('activity.clearedWithImages', {
						jobs: t('activity.jobCount', { count: n.jobs }),
						images: t('activity.imageCount', { count: n.blobs })
					})
				: t('activity.cleared', { jobs: t('activity.jobCount', { count: n.jobs }) })
		);
	}
	import { Ban, ChevronRight, CircleAlert, CircleCheck, RefreshCw } from './icons.ts';
	import { errorMessage, LocalizedError, message } from '../lib/message.ts';
	import { stopFailureNotices } from './stopFailures.ts';
	/** Cancel jobs and report what failed in one notice: a cancel whose save fails stays canceled in this tab (nothing is
	 *  sent from here), so it offers to save them again. Waiting jobs settle first, so none of them starts in a slot a
	 *  stopped job frees meanwhile, even when the tab running them is another one: while any of their stops is unsure,
	 *  the running jobs keep their slots and the notice says so. */
	async function cancelRecords(waiting: string[], running: string[] = []) {
		const target = otherQueueTab();
		const failures: { id: string; error: unknown }[] = [];
		const settle = async (ids: string[]) =>
			(await Promise.allSettled(ids.map((id) => queue.cancel(id)))).forEach((result, index) => {
				if (result.status === 'rejected') failures.push({ id: ids[index], error: result.reason });
			});
		let kept = false;
		for (const id of [...waiting, ...running]) stopping.add(id);
		try {
			await settle(waiting);
			kept = failures.length > 0 && running.length > 0;
			if (!kept) await settle(running);
		} finally {
			for (const id of [...waiting, ...running]) stopping.delete(id);
		}
		reportStopFailures(failures, (error) => activityStopError(error, target), kept);
		return failures.length > 0;
	}
	// Stops still waiting on PixelLab or on the tab running them (up to 15 s): shown as Stopping and not offered again.
	const stopping = new SvelteSet<string>();
	function reportStopFailures(
		failures: { id: string; error: unknown }[],
		explain: (error: LocalizedError) => string,
		kept = false
	) {
		for (const { error } of failures) console.error('cancel', error);
		const { unsaved, unconfirmed } = stopFailureNotices(failures);
		if (!unsaved.length && !unconfirmed) return;
		// One notice, so no part replaces another: running jobs left running, a stop PixelLab did not confirm (it can still
		// cost money, and saving again would not help) and cancels that only need saving again, with their Try again.
		const said = [
			...(kept ? [t('activity.runningKept')] : []),
			...(unconfirmed ? [explain(unconfirmed)] : []),
			...(unsaved.length ? [t('activity.cancelSaveFailed')] : [])
		].join(' ');
		toast(said, {
			tone: 'danger',
			error: unconfirmed,
			...(unsaved.length
				? { actionLabel: t('common.tryAgain'), action: () => saveCancelsAgain(unsaved) }
				: {})
		});
	}
	async function saveCancelsAgain(ids: string[]) {
		const failures: { id: string; error: unknown }[] = [];
		(await Promise.allSettled(ids.map((id) => queue.retryCancelSave(id)))).forEach(
			(result, index) => {
				if (result.status === 'rejected') failures.push({ id: ids[index], error: result.reason });
			}
		);
		reportStopFailures(failures, displayError);
	}

	let now = $state(Date.now());
	const balanceScope = crypto.randomUUID();
	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});
	const jobs = $derived([...$queue.jobs].reverse());
	type SavedReview = ReturnType<typeof savedGenerationReviews>[number];
	let savedReviews = $state.raw<SavedReview[]>([]);
	let reviewsUnread = $state(false);
	let reviewsRead = $state(false);
	onMount(() => {
		let mounted = true;
		void db.all<unknown>('projects').then(
			(projects) => {
				if (mounted) savedReviews = savedGenerationReviews(projects);
				reviewsRead = true;
			},
			(error: unknown) => {
				console.error('load saved generation reviews', error);
				if (mounted) reviewsUnread = true;
				reviewsRead = true;
			}
		);
		return () => {
			mounted = false;
		};
	});
	function savedReviewStatus(review: SavedReview) {
		if (review.kind === 'state') return stateStatusText(stateProgress(review.attempt, jobs));
		return displayMessage(appearanceStatus(review.attempt, jobs).text);
	}
	async function openSavedReview(review: SavedReview) {
		if (review.kind === 'appearance') {
			openAppearance(review.projectId, review.attempt.target.itemId);
			return;
		}
		const { projectId, attempt } = review;
		if (doc.id !== projectId) await openProject(projectId);
		if (doc.id !== projectId || ui.sheet !== 'activity') return;
		await refreshStateAttempts(projectId);
		if (
			doc.id === projectId &&
			ui.sheet === 'activity' &&
			Object.hasOwn(store.stateAttempts, attempt.token)
		)
			openStateReview(attempt.token);
	}
	const running = $derived(jobs.filter((r) => r.state === 'running' || r.state === 'submitting'));
	/** Next to start first. */
	const queued = $derived($queue.jobs.filter((r) => r.state === 'queued'));
	// Jobs keep the order in which they were first listed while any is live, and later ones join at the end: one that
	// finishes never puts another job's Stop under the pointer. The Waiting heading stands above the first job that has
	// not started, so a start moves only the heading past that job. With none live, all are grouped again.
	let listed = $state.raw<{ id: string; started: boolean }[]>([]);
	$effect.pre(() => {
		const current = [...running, ...queued].map(({ id }) => ({ id, started: false })),
			kept = current.length ? untrack(() => listed) : [];
		listed = [...kept, ...current.filter(({ id }) => !kept.some((row) => row.id === id))].map(
			({ id, started }) => ({ id, started: started || !queued.some((r) => r.id === id) })
		);
	});
	const firstWaiting = $derived(listed.findIndex(({ started }) => !started));
	const listedJobs = (rows: typeof listed) =>
		rows.flatMap(({ id }) => jobs.find((r) => r.id === id) ?? []);
	const generating = $derived(
		listedJobs(firstWaiting < 0 ? listed : listed.slice(0, firstWaiting))
	);
	const waiting = $derived(listedJobs(firstWaiting < 0 ? [] : listed.slice(firstWaiting)));
	/** At one width the element never gets shorter, so what stands below it stays where it is. */
	function keepHeight(element: HTMLElement) {
		let width = 0;
		const size = new ResizeObserver(() => {
			if (element.offsetWidth !== width) element.style.minHeight = '';
			width = element.offsetWidth;
			element.style.minHeight = `${element.offsetHeight}px`;
		});
		size.observe(element);
		return () => {
			size.disconnect();
			element.style.minHeight = '';
		};
	}
	const done = $derived(
		jobs.filter((r) => !['running', 'submitting', 'queued'].includes(r.state)).slice(0, 12)
	);
	// One that finished in its place above is not repeated, except a failure: its full notice belongs here.
	const recent = $derived(
		done.filter(
			(r) => r.state === 'failed' || r.state === 'lost' || !listed.some(({ id }) => id === r.id)
		)
	);
	// What one Stop all reaches now. A starting job is included: unsent, it is never sent; sent, it is stopped once PixelLab
	// accepts it. A saving one has already finished.
	const stoppable = $derived(
		[...queued, ...running.filter((r) => !r.saving)].filter((r) => !stopping.has(r.id))
	);
	// The jobs the open Stop all confirmation names: exactly those are stopped, even if others start or finish meanwhile.
	let stopAllTargets = $state.raw<JobRec[]>([]);
	// Every live job when the confirmation opened. One that starts later, such as the next step of a job that finished
	// meanwhile, was not approved: it keeps running, as the confirmation says, and the person is told afterward.
	let stopAllSeen = new Set<string>();
	function openStopAll() {
		stopAllSeen = new Set(jobs.filter(live).map((r) => r.id));
		stopAllTargets = stoppable;
	}
	async function stopAll() {
		const targets = stopAllTargets,
			seen = stopAllSeen;
		stopAllTargets = [];
		const failed = await cancelRecords(
			targets.filter((r) => r.state === 'queued').map((r) => r.id),
			targets.filter((r) => r.state !== 'queued').map((r) => r.id)
		);
		const later = jobs.filter((r) => live(r) && !seen.has(r.id));
		// A failed stop's notice comes first: it can still cost money, and these jobs stay listed in Activity.
		if (later.length && !failed)
			toast(t('activity.startedAfterStopAll', { count: later.length }), { tone: 'warning' });
	}
	// Job labels are persisted English records; only the generated joint-check label is display text.
	const creatingPending = $derived(creates.filter((run) => !run.projectId));
	const movingPending = $derived(moving.spec && !moving.done ? moving.spec : null);
	const setupPending = $derived(settingUp.spec && !settingUp.done ? settingUp.spec : null);
	// Every unsaved item draft: running ones, and stopped or reviewable ones that hold their slot until kept or discarded.
	const generatingItems = $derived(gens.filter((gen) => !gen.draft.acceptedAt));
	// A finished move waiting for its review on the open character stays here until it is saved or discarded.
	const moveReviews = $derived(
		Object.values(store.moveReviews).filter(
			(candidate) =>
				!(movingPending && moving.projectId === doc.id && movingPending.id === candidate.spec.id)
		)
	);
	// Items of the open character whose checks need a look (Wardrobe's badge), such as after a fit with item issues.
	const itemReviews = $derived.by(() => {
		const m = store.project?.manifest;
		if (!m || isDemo()) return [];
		return m.items.filter(
			(item) =>
				item.id !== m.rig.baseItem &&
				!outfitOnlyItem(item) &&
				healthOf(m, item) === 'look' &&
				!pendingMoves(doc.id, item.id).length
		);
	});
	const flowsPending = $derived(
		savedReviews.length ||
			creatingPending.length ||
			moveReviews.length ||
			itemReviews.length ||
			movingPending ||
			setupPending ||
			generatingItems.length ||
			moving.queued.length
	);
	const characterName = (id: string) =>
		store.projects.find((project) => project.id === id)?.name ?? t('common.character');
	let unopenedSetup = $state.raw<typeof settingUp.spec>(null);
	async function openWork(sheet: 'move' | 'setup', projectId?: string) {
		const setup = sheet === 'setup' ? setupPending : null;
		if (projectId && doc.id !== projectId) await openProject(projectId);
		if (ui.sheet !== 'activity') return;
		if (setup && (!projectId || doc.id !== projectId)) unopenedSetup = setup;
		else if (!projectId || doc.id === projectId) ui.sheet = sheet;
	}
	// A move, a frame repair or redraw, or the items drawn on a move ("Walk · Hat, Cape"; another character's items are not
	// loaded, so just its move). A held item's redraw on a move keeps the name the fitting step gave it.
	const jobName = (projectId: string, spec: MoveSpec) => {
		const job = displayMoveJob(
			savedMoveName(projectId, spec.id),
			spec,
			projectId === doc.id ? store.project?.manifest.items : undefined,
			displayDirection
		);
		if (spec.redrawItem) return t('activity.redrawFrames');
		if (spec.itemMethod !== 'grid') return job;
		return spec.fitItem ? t('itemGeneration.redrawOn', { move: job }) : t('activity.repairFrames');
	};
	const errorText = (r: JobRec) => displayMessage(queueErrorMessage(r, displayMessage) ?? '');
	const money = usdText;
	const gensText = (n: number) =>
		t('generationDetails.gens', { value: formatNumber(n, { maximumFractionDigits: 2 }) });
	// Persisted queue messages are English records. Translate the ones the app itself
	// generates; vendor text and saved errors are shown as received.
	const planWait = (raw: string) => {
		if (raw === 'Checking PixelLab plan before starting this workflow.')
			return t('activity.planWait.checking');
		if (raw === 'Waiting to verify your PixelLab plan. Retrying automatically.')
			return t('activity.planWait.verifying');
		const restriction = localizedPlanRestriction(raw);
		return restriction ? displayError(restriction) : raw;
	};
	const pct = (r: JobRec) => {
		const ps = r.jobs.map((s) => (s.done ? 1 : Math.min(1, s.progress ?? 0)));
		return ps.length ? Math.round((ps.reduce((a, b) => a + b, 0) / ps.length) * 100) : 0;
	};
	const mins = (ms: number) => {
		const s = Math.round(ms / 1000);
		return `${formatNumber(Math.floor(s / 60))}:${formatNumber(s % 60, {
			minimumIntegerDigits: 2
		})}`;
	};
	const endText = (r: JobRec) =>
		r.state === 'done'
			? r.finishedAt && r.submittedAt
				? mins(r.finishedAt - r.submittedAt)
				: t('activity.state.done')
			: stateText(r.state);
	const cost = (r: JobRec) => {
		const known = [r.gens ? gensText(r.gens) : '', r.usd ? money(r.usd) : '']
			.filter(Boolean)
			.join(' + ');
		return r.costUnknown
			? known
				? t('activity.costPlusUnknown', { cost: known })
				: t('activity.costUnknown')
			: known;
	};
	const sessionCost = $derived(
		[
			gensText($queue.sessionGens),
			$queue.sessionUsd ? money($queue.sessionUsd) : '',
			$queue.sessionUnknown
				? t('apiPeek.unknownCount', { count: formatNumber($queue.sessionUnknown) })
				: ''
		]
			.filter(Boolean)
			.join(' + ')
	);
</script>

<Sheet
	title={t('activity.title')}
	back={settingsNavigation.activityOpen ? closeSettingsActivity : undefined}
	backTo={t('export.sheet.settings')}
	loading={!reviewsRead}
	onclose={() => (ui.sheet = null)}
>
	{#snippet notice()}
		{#if $queue.recovering && !ui.waitingForTab}
			<p class="bu-notice" data-size="compact" data-tone="neutral" role="status">
				{t('tabGuidance.checking')}
			</p>
		{/if}
		{#if $queue.capacityRetryAt > now}
			<p class="bu-notice" data-size="compact" data-tone="neutral" role="status">
				{t('activity.busy', {
					seconds: formatNumber(Math.ceil(($queue.capacityRetryAt - now) / 1000))
				})}
			</p>
		{/if}
		{#if $queue.role === 'follower' && !ui.waitingForTab}
			<p class="bu-notice" data-size="compact" data-tone="neutral">
				<CircleAlert size={14} /><span>{@render switchTabCopy(t('activity.follower'))}</span>
			</p>
		{/if}
		{#if $queue.paused}
			<p class="bu-notice" data-size="compact" data-tone="warning">
				<CircleAlert size={14} />{$queue.paused === 'auth'
					? t('activity.pausedAuth')
					: $queue.paused === 'offline'
						? t('activity.pausedOffline')
						: $queue.paused === 'storage'
							? t('activity.pausedStorage')
							: t('activity.pausedCredits')}
				{#if $queue.paused !== 'offline'}<span class="api-action"
						><button
							class="bu-action btn sm"
							data-variant="outline"
							data-trail="activity.resume"
							onclick={() => ($queue.paused === 'auth' ? (ui.sheet = 'connect') : queue.resume())}
							>{$queue.paused === 'auth'
								? openerLabel(t('connectSheet.connect'))
								: t('activity.resume')}{#if $queue.paused === 'auth'}<SurfaceChevron />{/if}</button
						></span
					>{/if}
			</p>
		{/if}
	{/snippet}
	{#snippet developer()}
		<ApiPeek
			targets={[
				...(app.key
					? [
							{
								scope: 'balance-refresh',
								label: t('activity.refreshBalance'),
								plan: balancePlan(),
								activityScope: balanceScope
							}
						]
					: []),
				...($queue.paused && $queue.paused !== 'auth' && queued.length
					? [{ scope: 'queue-resume', label: t('activity.resumeWaiting'), plan: queuedPlan(jobs) }]
					: []),
				...running.flatMap((r) => [
					{
						scope: `job-${r.id}`,
						label: `${nice(r)} · ${r.id}`,
						plan: [],
						queueIds: [r.id],
						copyId: r.id
					},
					{
						scope: `job-stop-${r.id}`,
						label: t('activity.stopLabel', { job: `${nice(r)} · ${r.id}` }),
						plan: cancelPlan(r)
					}
				]),
				...done.map((r) => ({
					scope: `job-${r.id}`,
					label: `${nice(r)} · ${r.id}`,
					plan: [],
					queueIds: [r.id],
					copyId: r.id
				}))
			]}
		/>
	{/snippet}

	<div class="act-list" {@attach listed.length > 0 && keepHeight}>
		{#if reviewsUnread}<ProblemNotice error={message('paidReview.loadFailed')} />{/if}
		{#if flowsPending}
			<section class="act-group" aria-label={t('activity.pendingWork')}>
				<span class="section-title">{t('activity.pendingWork')}</span>
				<ul>
					{#each savedReviews as review (review.attempt)}
						{@const subject =
							review.kind === 'state'
								? savedMoveName(review.projectId, review.attempt.id)
								: review.itemName}
						{@const label =
							review.kind === 'state' ? t('creationSettings.state') : t('appearance.title')}
						{@render workRow(
							[label, subject, review.characterName].filter(Boolean).join(' · '),
							savedReviewStatus(review),
							() =>
								void openSavedReview(review).catch((error: unknown) =>
									toast(errorMessage(error), { tone: 'danger', error })
								)
						)}
					{/each}
					{#each creatingPending as run (run.id)}
						{@render workRow(
							`${t('newCharacterButton.newCharacter')} · ${run.spec.name}`,
							run.error ? t('generation.status.needsAttention') : t('activity.inProgress'),
							run.error && !run.running ? () => reviewFailedCreate(run.id) : undefined
						)}
					{/each}
					{#if movingPending}
						{@const task = jobName(moving.projectId, movingPending)}
						{@render workRow(
							`${task} · ${characterName(moving.projectId)}`,
							moving.repairReview
								? t('activity.readyToReview')
								: moving.error
									? t('generation.status.needsAttention')
									: t('activity.inProgress'),
							() => void openWork('move', moving.projectId)
						)}
					{/if}
					{#each moveReviews as candidate (candidate.spec.id)}
						{@render workRow(
							`${jobName(doc.id, candidate.spec)} · ${characterName(doc.id)}`,
							t('activity.readyToReview'),
							() => openMoveReview(candidate.spec.id)
						)}
					{/each}
					{#each itemReviews as item (item.id)}
						{@render workRow(
							`${item.name} · ${characterName(doc.id)}`,
							displayMessage(HEALTH_LABEL.look),
							() => void openItemReview(doc.id, item.id)
						)}
					{/each}
					{#if setupPending}
						{@render workRow(
							`${t('activity.characterSetup')} · ${characterName(setupPending.projectId)}`,
							settingUp.error ? t('generation.status.needsAttention') : t('activity.inProgress'),
							() => void openWork('setup', setupPending.projectId),
							unopenedSetup === setupPending && settingUp.error
								? () => void dismissSetup()
								: undefined
						)}
					{/if}
					{#each moving.queued as work (work)}
						{@render workRow(
							`${jobName(work.projectId, work.spec)} · ${characterName(work.projectId)}`,
							// The queue goes on only once the result above is reviewed: say so instead of a bare Waiting.
							moving.repairReview && movingPending
								? t('activity.waitingForReview', {
										name: jobName(moving.projectId, movingPending)
									})
								: t('activity.waiting')
						)}
					{/each}
					{#each generatingItems as gen (gen.draft.spec.id)}
						{@render workRow(
							`${gen.input.name} · ${characterName(gen.draft.rigId)}`,
							gen.phase === 'failed'
								? t('generation.status.needsAttention')
								: gen.phase === 'review'
									? t('activity.readyToReview')
									: t('activity.inProgress'),
							() => void openDraft(gen)
						)}
					{/each}
				</ul>
			</section>
		{/if}
		{#if ui.waitingForTab}
			<div class="bu-notice" data-size="compact" data-tone="warning" role="status">
				<CircleAlert size={18} />
				<div class="waiting-copy">
					<h3 class="section-title">
						{t($queue.recovering ? 'tabGuidance.checking' : 'activity.waitingTitle')}
					</h3>
					{#if !$queue.recovering}<p>{@render switchTabCopy(t('activity.waitingBody'))}</p>{/if}
					<!-- Leaving Activity cancels the waiting click (Studio.svelte), so this leaves it the same way. -->
					<button
						class="bu-action btn sm"
						data-variant="outline"
						data-trail="activity.cancelRequest"
						onclick={() => (ui.sheet = null)}>{t('activity.cancelRequest')}</button
					>
				</div>
			</div>
		{/if}
		{#if !ui.waitingForTab && !running.length && !queued.length && !flowsPending}<p class="muted">
				{t('activity.nothing')}
			</p>{/if}
		{#if isDesktop()}
			{#await import('../desktop/ui/SpendingActivity.svelte') then { default: SpendingActivity }}
				<SpendingActivity />
			{:catch error}
				{console.warn('PixelDoll could not load the AI spending activity view.', error) ?? ''}
			{/await}
		{/if}
		<PixelLabUsage>
			{#snippet actions()}
				{#if app.key}<span class="api-action"
						><button
							class="bu-action btn icon plain"
							data-variant="quiet"
							aria-label={t('activity.refreshBalance')}
							data-trail="activity.refreshBalance"
							onclick={() =>
								refreshBalance({
									activityScope: balanceScope,
									// Persisted activity records keep their English label; it is copied verbatim.
									label: 'Refresh balance',
									background: false
								})}><RefreshCw size={14} /></button
						></span
					>{:else if !ui.waitingForTab}<button
						class="bu-action btn sm"
						data-variant="outline"
						data-trail="activity.connect"
						onclick={() => (ui.sheet = 'connect')}
						>{openerLabel(t('connectSheet.connect'))}<SurfaceChevron /></button
					>{/if}
			{/snippet}
		</PixelLabUsage>
		<p class="faint small" data-testid="queue-capacity">
			{t('activity.capacity', { count: $queue.concurrency })}
		</p>
		{#if stoppable.length}
			<div class="stop-all">
				<p class="faint small">{t('activity.stopNoRefund')}</p>
				{#if stoppable.length > 1}<button
						class="bu-action btn sm"
						data-variant="outline"
						data-trail="activity.stopAll"
						onclick={openStopAll}>{t('activity.stopAll')}</button
					>{/if}
			</div>
		{/if}
	</div>
	{@render liveJobs(t('activity.generating'), generating)}
	{@render liveJobs(t('activity.waiting'), waiting)}
	{#if running.some((r) => r.state === 'submitting')}<p
			class="faint small"
			id="activity-submitting-stop"
		>
			{t('activity.stopMayWait')}
		</p>{/if}
	{#if recent.length}
		<section class="act-group">
			<span class="section-title">{t('activity.recent')}</span>
			<ul>
				{#each recent as r (r.id)}
					<li>
						{@render stateIcon(r)}
						<span class="act-main"
							><b>{nice(r)}</b>{@render modelNote(r)}
							{#if r.state === 'failed' || r.state === 'lost'}
								<!-- The problem's own title says what happened, so the state word is not repeated above it. -->
								<ProblemNotice
									error={errorText(r)}
									kind={recordProblemKind(r)}
									name={nice(r)}
									listed
									report={{ area: 'Activity', ...jobProblem(r) }}
								/>
								{#if planMayExplain(app.balance, r) && paidRetryLeads(recordProblemKind(r))}<span
										class="muted small"
									>
										{t('activity.tierHint', { tier: formatNumber(requestTier(r)) })}
									</span>{/if}
							{:else}<span class="muted small">{endText(r)}</span>{/if}
						</span>
						<span class="act-meta num muted">{cost(r)}</span>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
	{#if $queue.sessionGens || $queue.sessionUsd || $queue.sessionUnknown}<p class="faint small">
			{t('activity.session', { cost: sessionCost })}
		</p>{/if}
	<details class="disclosure">
		<summary><ChevronRight size={14} />{t('common.details')}</summary>
		<div>
			<div class="field-row small">
				<button
					class="bu-action btn sm"
					data-variant="outline"
					data-trail="activity.clear"
					onclick={clear}
					disabled={$queue.role === 'follower'}
					title={$queue.role === 'follower'
						? ownerGuidance(t('activity.clearFollower'), true)
						: undefined}>{t('activity.clear')}</button
				>
			</div>
			<div style="overflow:auto;max-height:240px">
				<table class="ledger">
					<thead
						><tr
							><th>{t('activity.ledger.job')}</th><th>{t('activity.ledger.endpoint')}</th><th
								>{t('activity.ledger.state')}</th
							><th>{t('common.cost')}</th></tr
						></thead
					>
					<tbody
						>{#each jobs.slice(0, 50) as r (r.id)}
							{@const error = errorText(r)}
							<tr
								><td>{r.label}{@render modelNote(r)}</td><td class="mono">{r.endpoint}</td><td
									title={error || undefined}
									>{stateText(r.state)}{r.attempts > 1
										? ` ${t('activity.attempt', { attempt: formatNumber(r.attempts) })}`
										: ''}{error ? ` · ${error.slice(0, 80)}` : ''}</td
								><td class="num">{cost(r)}</td></tr
							>{/each}</tbody
					>
				</table>
			</div>
		</div>
	</details>
</Sheet>

{#if stopAllTargets.length}
	<ConfirmDialog
		title={t('activity.stopAllTitle', { count: stopAllTargets.length })}
		action={t('activity.stopAll')}
		cancel={t('activity.dontStop')}
		oncancel={() => (stopAllTargets = [])}
		onconfirm={stopAll}
	>
		<p>{t('activity.stopAllBody')}</p>
	</ConfirmDialog>
{/if}

{#snippet switchTabCopy(text: string)}
	{text}{#if $queue.role === 'follower'}
		{@const tab = ownerTabTitle()}
		{#if tab}
			{#snippet title()}<strong>{tab}</strong>{/snippet}
			{' '}<RichMessage key="tabGuidance.findOwner" slots={{ title }} />
		{/if}
	{/if}
{/snippet}

{#snippet stateIcon(r: JobRec)}
	{#if r.state === 'done'}<CircleCheck
			size={16}
			style="color:var(--ok)"
		/>{:else if r.state === 'canceled'}<Ban size={16} class="muted" />{:else}<CircleAlert
			size={16}
			style="color:var(--bad)"
		/>{/if}
{/snippet}

{#snippet liveJobs(title: string, rows: JobRec[])}
	{#if rows.length}
		<section class="act-group">
			<span class="section-title">{title}</span>
			<ul class="live-jobs">
				{#each rows as r (r.id)}<li {@attach keepHeight}>{@render liveJob(r)}</li>{/each}
			</ul>
		</section>
	{/if}
{/snippet}

{#snippet liveJob(r: JobRec)}
	{#if r.state === 'queued'}
		<Ring size={18} value={0} /><span class="act-main"
			><b>{nice(r)}</b>{@render modelNote(r)}<span class="muted small"
				>{r.waitingForPlan
					? planWait(r.waitingForPlan)
					: Math.max(r.nextAt, $queue.capacityRetryAt) > now
						? t('activity.retryIn', {
								seconds: formatNumber(
									Math.ceil((Math.max(r.nextAt, $queue.capacityRetryAt) - now) / 1000)
								)
							})
						: !app.key
							? t('activity.needsKey')
							: t('activity.state.queued')}</span
			></span
		>
		<span class="act-meta"
			>{#if stopping.has(r.id)}<span class="muted">{t('activity.stopping')}</span>{:else}<button
					class="bu-action btn link small"
					data-variant="quiet"
					data-trail="activity.cancelQueued"
					onclick={() => void cancelRecords([r.id])}>{t('common.cancel')}</button
				>{/if}</span
		>
	{:else if live(r)}
		{@const waiting = !r.jobs.some((s) => !!s.id)}
		<Ring size={18} value={waiting ? undefined : pct(r)} /><span class="act-main"
			><span class="api-action"><b>{nice(r)}</b></span>{@render modelNote(r)}<span
				class="muted small"
				>{[
					waiting
						? t('activity.waitingForPixelLab')
						: formatNumber(pct(r) / 100, { style: 'percent' }),
					r.jobs[0]?.queuePosition
						? t('activity.inLine', {
								position: formatNumber(r.jobs[0].queuePosition)
							})
						: ''
				]
					.filter(Boolean)
					.join(' · ')}</span
			></span
		>
		<span class="act-meta num"
			>{r.submittedAt ? mins(now - r.submittedAt) : ''}<br /><span class="api-action"
				>{#if r.saving}{t('activity.saving')}{:else if stopping.has(r.id)}<span class="muted"
						>{t('activity.stopping')}</span
					>{:else}<button
						class="bu-action btn link small"
						data-variant="quiet"
						aria-describedby={r.state === 'submitting' ? 'activity-submitting-stop' : undefined}
						data-trail="activity.stop"
						onclick={() => void cancelRecords([r.id])}>{t('activity.stop')}</button
					>{/if}</span
			></span
		>
	{:else}
		{@render stateIcon(r)}<span class="act-main"
			><b>{nice(r)}</b>{@render modelNote(r)}<span class="muted small">{endText(r)}</span></span
		>
		<span class="act-meta num muted">{cost(r)}</span>
	{/if}
{/snippet}

{#snippet modelNote(job: JobRec)}
	{@const model = jobModelLabel(job)}
	{#if model}<span class="muted small model-note">{model}</span>{/if}
{/snippet}

{#snippet workRow(label: string, status: string, open?: () => void, dismiss?: () => void)}
	<li>
		<span class="act-main"><span>{label}</span><span class="muted small">{status}</span></span>
		{#if dismiss}<button
				class="bu-action btn sm"
				data-variant="outline"
				disabled={doc.loading || $queue.role === 'follower'}
				data-trail="activity.dismiss"
				onclick={dismiss}>{t('setup.dismiss')}</button
			>{:else if open}<button
				class="bu-action btn sm"
				data-variant="outline"
				aria-label={t('activity.openWorkNamed', { label })}
				data-trail="activity.openWork"
				disabled={doc.loading || $queue.role === 'follower'}
				onclick={open}>{openerLabel(t('activity.openWork'))}<SurfaceChevron /></button
			>{/if}
	</li>
{/snippet}

<style>
	.stop-all {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.stop-all p {
		flex: 1 1 16rem;
		margin: 0;
	}
	.model-note {
		display: block;
		overflow-wrap: anywhere;
	}
	/* A waiting job leaves room for the time and Stop it shows once it runs; Stop is a full touch target on phones. */
	.live-jobs li {
		min-height: 38px;
	}
	@media (max-width: 599px), (max-height: 499px) {
		.live-jobs li {
			min-height: 61px;
		}
	}
	.ledger td:first-child {
		min-inline-size: 11rem;
	}
	.act-main {
		overflow-wrap: anywhere;
	}
	.waiting-copy {
		display: grid;
		gap: 4px;
	}
</style>
