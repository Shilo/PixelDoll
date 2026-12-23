<script lang="ts">
	// A move under way: its progress, a failure and how to recover from it, the repair or redraw review, and the Skeleton
	// V3 offer. New move itself is a creation screen (creation/NewMove.svelte).
	import { Ring } from '@shilo/bronze-ui/svelte';
	import { ownerGuidance } from './tabGuidance.svelte.ts';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import Sheet from './Sheet.svelte';
	import { choiceLabel } from './modelPickers.ts';
	import Sprite from './Sprite.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import PaidReview from './PaidReview.svelte';
	import { moveTemplatePrompt, type MoveAnimationOptions } from './moveAnimationOptions.ts';
	import { default as ApiPeek } from './ApiPeek.svelte';
	import { movePlan } from './apiPlans.ts';
	import { formDrafts } from './formDrafts.ts';
	import * as db from '../lib/store/db.ts';
	import { stableStringify } from '../lib/image/hash.ts';
	import type { StoredProject } from '../lib/store/project.ts';
	import type { DirectionName } from '../lib/store/manifest.ts';
	import { clipKeypoints } from '../lib/items/items.ts';
	import { setupRedoMoves } from '../lib/rig/setup.ts';
	import { captureSubmitCredential, live, queue } from '../lib/pixellab/queue.ts';
	import { RequestStoppedError } from '../lib/pixellab/paid-results.ts';
	import { playbackClips } from '../lib/runtime/timeline.js';
	import {
		MOVE_STEPS,
		reviewItemFitStanding,
		reviewItemMove,
		reviewMoveRecovery,
		reviewMoveResults,
		moveStartChanged,
		savedItemFramesUsable,
		skeletonMoveReview,
		moveMinimumTier,
		type MovePaidOption,
		type MovePaidReview,
		type MoveSpec,
		type BodyPaletteRepairPlan,
		type KeepBodyPlan,
		type MeasurementRecoveryPlan
	} from './create.ts';
	import { isAuthoredAction, rigMoveActions, STANDING_REGISTRATION_GENS } from './movePricing.ts';
	import {
		activeStoredProject,
		ui,
		doc,
		store,
		isDemo,
		moving,
		settingUp,
		startMove,
		studioRetrySpec,
		activityScopeFor,
		queueMoves,
		keepMoveBody,
		matchMoveBodyColors,
		continueStoppedMove,
		retryMoveMeasurements,
		resolveRepairReview,
		dismissMove,
		toast,
		openNewMove,
		openProject,
		pendingMoves,
		withKey,
		generationPurchase
	} from './state.svelte.ts';
	import { bodyQualityNote, displayMoveJob, plainReasonMessage } from './model.ts';
	import { displayMove } from './displayMove.ts';
	import { displayDirection as directionLabel } from './displayDirection.ts';
	import { Check, ChevronRight, CircleAlert } from './icons.ts';
	import { app, showUsdFunding } from '../lib/app.svelte.ts';
	import { tierDecision } from '../lib/pixellab/plans.ts';
	import TierNotice from './TierNotice.svelte';
	import { displayError, displayMessage, errorMessage } from '../lib/i18n.ts';
	import {
		errorKey,
		errorTranslation,
		LocalizedError,
		message,
		sameMessage,
		type Message
	} from '../lib/message.ts';
	import { displayNestedMessage } from './nestedMessage.ts';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import ProblemNotice from './ProblemNotice.svelte';
	import { requestFailure } from './problemSummary.ts';

	const m = $derived(store.project?.manifest);
	let rec = $state.raw<StoredProject | null>(null);
	// The character whose record was last read: until it is, readiness is unknown and nothing claims setup is needed.
	let recFor = $state('');
	let recAttempt = $state.raw<{ failure: typeof moving.error; seed?: number }>({ failure: '' });
	let recError = $state('');
	// Re-read after a failure (a move saves its body and finished item views before failing, and Try again is priced from
	// them) and after Frame size replaced the character.
	$effect(() => {
		const id = doc.id;
		const failure = moving.error;
		const seed = moving.spec?.seed;
		void store.project;
		void moving.done;
		let current = true;
		if (!isDemo())
			void db.get<StoredProject>('projects', id).then(
				(r) => {
					if (!current) return;
					rec = r ?? null;
					recFor = id;
					recAttempt = { failure, seed };
					recError = '';
				},
				(error: unknown) => {
					if (!current) return;
					rec = null;
					recFor = failure ? id : '';
					recAttempt = { failure, seed };
					recError = displayError(error);
					if (!failure) toast(errorMessage(error), { tone: 'danger', error });
				}
			);
		return () => {
			current = false;
		};
	});
	const ok = $derived(!!m && !!rec && recFor === doc.id);
	const sourceClips = $derived(playbackClips(m?.rig.animations ?? []));
	const stateIds = $derived(
		new Set(sourceClips.filter((a) => a.kind === 'state').map((a) => a.key))
	);
	const specAccess = (
		spec: MoveSpec | undefined,
		record: StoredProject | null | undefined = activeStoredProject()
	) => {
		const manifest = record?.manifest ?? (record === null ? undefined : m);
		try {
			if (record && spec?.itemsOnly) reviewItemFitStanding(record, spec);
			return {
				tier: manifest && spec ? moveMinimumTier(manifest, spec, record ?? undefined) : 0,
				error: ''
			};
		} catch (error) {
			return { tier: 0, error: displayError(error) };
		}
	};
	const tierBlocked = (required: number) =>
		tierDecision(app.balance, { required }).kind === 'required';
	const mine = $derived(!!moving.spec && moving.projectId === doc.id);
	let reviewingSkeletonFor = $state.raw<MoveSpec | null>(null);
	// An item sheet's views that failed a check are kept only on request; with none passing, nothing is chosen yet.
	let keepFailed = $state(false);
	const nothingChosen = $derived(
		!!moving.repairReview?.failed?.length && !moving.repairReview.passClip && !keepFailed
	);
	const skeletonOffer = $derived.by(() => {
		if (!mine || !moving.spec || !m || !rec || !ok || moving.repairReview) return;
		if (
			moving.queued.some((entry) => entry.projectId === doc.id && entry.spec.id === moving.spec?.id)
		)
			return;
		return skeletonMoveReview(
			{ ...rec, manifest: m },
			moving.spec,
			moving.error,
			moving.done ? moving.qualityDirs : []
		);
	});
	const skeletonReview = $derived(
		reviewingSkeletonFor && reviewingSkeletonFor === moving.spec ? skeletonOffer : undefined
	);
	const progress = $derived(mine && !skeletonReview);
	const repairReview = $derived(progress ? moving.repairReview : null);
	// The item sheet is a reviewed redraw too: it is compared before it replaces frames (lib/items/run.ts sheetItemMove).
	const sheetRedraw = $derived(!!moving.spec?.redrawItem || moving.spec?.itemMethod === 'sheet');
	const maskedRedraw = $derived(!!moving.spec?.fitItem && moving.spec.itemMethod === 'grid');
	const redrawing = $derived(sheetRedraw || maskedRedraw);
	// Only a failed attempt has saved frames to recover; a finished or accepted one is already saved.
	const savedItemFrames = $derived(
		!!moving.error && !moving.done && savedItemFramesUsable(moving.spec, moving.error, $queue.jobs)
	);
	const repriceItemRetry = (spec: MoveSpec) =>
		spec.itemsOnly && (!spec.itemMethod || spec.itemMethod === 'grid');
	const reviewItemRetry = (record: StoredProject, spec: MoveSpec) => {
		const { manifest } = record;
		const measured =
			spec.measureItemJoints &&
			spec.dirs?.every((dir) => clipKeypoints(manifest.rig, spec.id, dir));
		return reviewItemMove(
			manifest,
			measured ? { ...spec, measureItemJoints: undefined } : spec,
			setupRedoMoves(record),
			record
		);
	};
	const retryQuote = $derived.by((): { spec?: MoveSpec; error?: string } => {
		if (!moving.spec) return {};
		const spec = {
			...moving.spec,
			reuseItemFrames: undefined,
			measurementRecovery: undefined,
			bodyPaletteRepair: undefined,
			recoveryQuote: undefined,
			moveReplay: undefined,
			itemPoseApproval: undefined
		};
		if (!repriceItemRetry(spec)) return { spec };
		// A replacement with a new seed cannot reuse the previous replacement's saved batches.
		if (spec.replaceItemFrames) spec.seed = 0;
		if (
			recFor !== moving.projectId ||
			recAttempt.failure !== moving.error ||
			recAttempt.seed !== moving.spec.seed
		)
			return {};
		if (!rec) return { error: recError };
		try {
			return { spec: reviewItemRetry(rec, spec) };
		} catch (error) {
			return { error: displayError(error) };
		}
	});
	const retrySpec = $derived(retryQuote.spec);
	const resumeRegistration = $derived(
		!!retrySpec?.templateRegistration && (recFor !== moving.projectId || !rec?.character?.id)
	);
	const registrationReceipt = $derived.by(() => {
		if (!resumeRegistration) return;
		const error = moving.error;
		const failure =
			error instanceof RequestStoppedError
				? $queue.jobs.find((job) => job.id === error.recordId)
				: undefined;
		return failure?.endpoint === '/create-character-v3'
			? failure
			: $queue.jobs.find(
					(job) =>
						(job.activityScope === retrySpec?.templateRegistration?.scope ||
							(moving.progress?.step === 'register' && moving.progress.recIds.includes(job.id))) &&
						job.endpoint === '/create-character-v3'
				);
	});
	const unusableRegistration = $derived(
		!!registrationReceipt &&
			!live(registrationReceipt) &&
			(registrationReceipt.state !== 'done' ||
				!(registrationReceipt.response as { character_id?: string } | undefined)?.character_id)
	);
	const retryAccess = $derived(
		retryQuote.error
			? { tier: 0, error: retryQuote.error }
			: specAccess(retrySpec, rec?.id === moving.projectId ? rec : null)
	);
	const retryPlan = $derived(
		moving.error && retrySpec && !retryAccess.error && !resumeRegistration
			? movePlan(
					rec?.id === moving.projectId ? rec : null,
					repriceItemRetry(retrySpec) ? retrySpec : { ...retrySpec, seed: undefined }
				)
			: []
	);
	const retryTier = $derived(retryAccess.tier);
	const recoveryAccess = $derived(
		specAccess(
			moving.spec ?? undefined,
			rec?.id === moving.projectId ? rec : (activeStoredProject(moving.projectId) ?? null)
		)
	);
	const recoveryTier = $derived(recoveryAccess.tier);
	const retryGens = $derived(
		resumeRegistration && retrySpec?.templateRegistration
			? +(
					retrySpec.templateRegistration.moveGens +
					(registrationReceipt && !unusableRegistration ? 0 : STANDING_REGISTRATION_GENS)
				).toFixed(2)
			: Math.ceil(
					retrySpec && repriceItemRetry(retrySpec)
						? (retrySpec.itemReview?.gens ?? 0)
						: retryPlan.reduce((sum, call) => sum + (call.generations ?? 0), 0)
				)
	);
	const ownQueued = $derived(moving.queued.filter((q) => q.projectId === moving.projectId));
	// Another character's failed move holds every new move until its attempt is resolved.
	const holder = $derived(
		!mine && moving.spec && (moving.error || moving.repairReview)
			? (store.projects.find((p) => p.id === moving.projectId)?.name ??
					t('moveSheet.thatCharacter'))
			: ''
	);
	const steps = $derived(
		MOVE_STEPS.filter((step) =>
			step.id === 'register'
				? !!moving.spec?.templateRegistration
				: step.id === 'items'
					? !!moving.spec?.items.length
					: step.id === 'joints'
						? !!moving.spec?.measureItemJoints
						: !moving.spec?.itemsOnly
		)
	);
	const stepIx = $derived(steps.findIndex((step) => step.id === moving.progress?.step));
	const nice = (s: string) => displayMove(s, [...(m?.rig.animations ?? []), ...stateIds]);
	const jobName = (spec: MoveSpec) => displayMoveJob(nice(spec.id), spec, m?.items, directionLabel);
	const decimal = (n: number) =>
		formatNumber(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
	const usd = (n: number) =>
		formatNumber(n, {
			style: 'currency',
			currency: 'USD',
			minimumFractionDigits: 3,
			maximumFractionDigits: 3
		});
	let recovery = $state.raw<MeasurementRecoveryPlan | null>(null);
	let recoveryError = $state.raw<Message | string>('');
	let recoveryChecking = $state(false);
	let recoveryUnavailable = $state.raw<Message[]>([]);
	let colorRepair = $state.raw<BodyPaletteRepairPlan | null>(null);
	// Frames are decoded images: keep them raw rather than deeply proxied.
	let keep = $state.raw<KeepBodyPlan | null>(null);
	let paid = $state.raw<MovePaidReview | null>(null);
	/** The paid-result review of a stopped move is loading: whether a request is still at PixelLab is not known yet, so
	 *  Generate again waits for it. A failed load shows a free Try again instead; startMove still refuses a fresh attempt
	 *  while a request of the move is live. */
	let paidLoading = $state(false),
		paidUnread = $state(false),
		paidReads = $state(0);
	// The same stop by its code and values, never by comparing displayed text.
	// The failed request behind the error, as Activity lists it: what PixelLab reported, with what it charged.
	const failed = $derived(requestFailure($queue.jobs, moving.error));
	const failedKind = $derived(failed?.kind);
	const failedRecord = $derived(failed?.record);
	const errorInReview = $derived(
		!!moving.error &&
			!!paid?.views.some((view) =>
				view.notes.some((note) => sameMessage(note, errorTranslation(moving.error)))
			)
	);
	const hasFrameRecovery = $derived(
		!!(savedItemFrames && !recoveryAccess.error) || !!(recovery || colorRepair || keep)
	);
	const changeStart = $derived(moveStartChanged(moving.error));
	const visiblePaidReview = $derived(
		paid && changeStart ? { ...paid, options: paid.options.filter((option) => !option.paid) } : paid
	);
	// A free way on (keep, recover or resume what was paid for) leads, so the paid Generate again is secondary to it.
	const freeWayOn = $derived(hasFrameRecovery || !!paid?.options.some((option) => !option.paid));
	const keepK = $derived(Math.max(1, Math.floor(ui.dpr * (ui.size === 'compact' ? 1 : 1.5))));
	const ledgerStates = $derived($queue.jobs.map((r) => `${r.id}:${r.state}`).join('|'));
	$effect(() => {
		void ledgerStates; // Re-check finished siblings without decoding PNGs on every progress poll.
		void paidReads; // Try again reads the review again
		const projectId = moving.projectId,
			spec = moving.spec && $state.snapshot(moving.spec),
			error = moving.error;
		let current = true;
		recovery = null;
		colorRepair = null;
		keep = null;
		paid = null;
		paidLoading = false;
		paidUnread = false;
		recoveryError = '';
		recoveryUnavailable = [];
		recoveryChecking = false;
		if (
			mine &&
			error &&
			spec &&
			!moving.done &&
			!resumeRegistration &&
			spec.itemMethod !== 'grid'
		) {
			recoveryChecking = true;
			paidLoading = true;
			void reviewMoveRecovery(projectId, spec)
				.then((review) => {
					if (!current) return;
					recovery = review.recovery ?? null;
					colorRepair = review.colorRepair ?? null;
					keep = review.keep ?? null;
					recoveryUnavailable = review.unavailableMessages ?? [];
				})
				.catch((error: unknown) => {
					console.error('move frame recovery', error);
					if (current && !changeStart) paidUnread = true;
				})
				.finally(() => {
					if (current) recoveryChecking = false;
				});
			void reviewMoveResults(projectId, spec)
				.then((results) => {
					if (current) paid = results ?? null;
				})
				.catch((error: unknown) => {
					console.error('move paid results', error);
					if (current) paidUnread = true;
				})
				.finally(() => {
					if (current) paidLoading = false;
				});
		}
		return () => {
			current = false;
		};
	});
	function showChangedRecovery(error: unknown) {
		paidReads++;
		// Connect unmounts this sheet. The returned sheet owns its new review, and the shared toast survives that mount.
		toast(errorMessage(error), { tone: 'danger', error });
	}

	function continueRecovery<T extends MeasurementRecoveryPlan>(
		plan: T | null,
		run: (projectId: string, spec: MoveSpec, plan: T) => Promise<void>
	) {
		if (!moving.spec || !plan) return;
		const projectId = moving.projectId,
			spec = $state.snapshot(moving.spec),
			gens = +(plan.gens + (plan.equipment?.gens ?? 0)).toFixed(2);
		const go = () => {
			ui.sheet = 'move';
			void run(projectId, spec, plan).catch(showChangedRecovery);
		};
		if (gens) {
			const name = displayMoveJob(nice(spec.id), { ...spec, itemsOnly: true }, m?.items);
			withKey(go, plan.equipment?.tier ?? 0, generationPurchase(name, gens));
		} else go();
	}

	// A new seed while a reviewed request is still at PixelLab would buy that view again before its result is known.
	const paidRunning = $derived(
		paidLoading ||
			!!paid?.views.some((view) => view.state === 'running') ||
			!!(registrationReceipt && live(registrationReceipt))
	);
	/** A reviewed way on keeps the move's seed, so completed requests are reused; only a paid one needs the key. Make room
	 *  adjusts the frame first (free; this stopped move waits for it) and then continues the same move. */
	function choosePaid(option: MovePaidOption) {
		const prior = moving.spec;
		const projectId = moving.projectId,
			spec = $state.snapshot(option.spec),
			change = option.change && { ...option.change },
			reviewed = option.reviewed && $state.snapshot(option.reviewed);
		const stillStopped = () =>
			!!prior &&
			moving.spec === prior &&
			moving.projectId === projectId &&
			!!moving.error &&
			!moving.done;
		const reopen = () => {
			if (moving.projectId === projectId && moving.error && !moving.done) ui.sheet = 'move';
			showChangedRecovery(
				new LocalizedError(
					'The character or move changed. Reopen the review before continuing.',
					'moveSheet.checkpoint.changed'
				)
			);
		};
		const go = () => {
			if (!stillStopped()) return reopen();
			ui.sheet = 'move';
			// A change since this review (another tab) means the planned frame change and its price no longer apply.
			void continueStoppedMove(projectId, spec, stillStopped, change, reviewed).catch((error) =>
				errorKey(error) === 'moveSheet.checkpoint.changed' ? reopen() : showChangedRecovery(error)
			);
		};
		if (option.paid) withKey(go, 0, generationPurchase(jobName(spec), option.gens));
		else go();
	}
	function generateMoveAgain() {
		const prior = moving.spec;
		if (
			!prior ||
			!retrySpec ||
			(repriceItemRetry(retrySpec) && !retryGens) ||
			paidRunning ||
			retryAccess.error ||
			tierBlocked(retryTier)
		)
			return;
		const projectId = moving.projectId;
		const approved = $state.snapshot(retrySpec);
		const tier = retryTier;
		const registerAgain = unusableRegistration;
		const quote = retryGens;
		const quotedKey = app.key;
		if (registerAgain && (!quotedKey || app.keyRejected)) {
			withKey(() => {
				if (moving.spec === prior && moving.projectId === projectId) ui.sheet = 'move';
			}, retryTier);
			return;
		}
		const retried = studioRetrySpec(approved);
		const spec: MoveSpec = {
			...retried,
			templateRegistration: resumeRegistration ? retried.templateRegistration : undefined,
			attempt: undefined,
			seed:
				resumeRegistration && !registerAgain
					? prior.seed
					: 1 + Math.floor(Math.random() * 1_000_000)
		};
		if (registerAgain && spec.templateRegistration) {
			const scope = activityScopeFor('move', spec.seed);
			spec.activityScope = scope;
			spec.templateRegistration = {
				...spec.templateRegistration,
				scope,
				seed: (spec.templateRegistration.seed + 1) & 0x7fffffff
			};
		}
		const stillStopped = () =>
			moving.spec === prior && moving.projectId === projectId && !!moving.error && !moving.done;
		const confirm = async () => {
			if (registerAgain) spec.templateCredential = await captureSubmitCredential(quotedKey);
			if (
				(registerAgain && (app.key !== quotedKey || app.keyRejected)) ||
				!stillStopped() ||
				retryGens !== quote ||
				unusableRegistration !== registerAgain ||
				paidRunning
			) {
				toast(message('genCard.estimateFailed'), { tone: 'warning' });
				return;
			}
			if (repriceItemRetry(approved)) {
				const latest = await db.get<StoredProject>('projects', projectId);
				if (!stillStopped() || !latest)
					return toast(message('moveSheet.checkpoint.changed'), { tone: 'warning' });
				const current = reviewItemRetry(latest, spec);
				const access = specAccess(current, latest);
				if (
					stableStringify(current.itemFitStanding) !== stableStringify(approved.itemFitStanding) ||
					stableStringify(current.itemReview) !== stableStringify(approved.itemReview) ||
					access.tier !== tier ||
					access.error ||
					paidRunning
				) {
					rec = latest;
					if (doc.id === projectId) ui.sheet = 'move';
					return toast(message('moveSheet.checkpoint.changed'), { tone: 'warning' });
				}
			}
			ui.sheet = 'move';
			await startMove(projectId, spec);
		};
		withKey(
			() => void confirm().catch(showChangedRecovery),
			tier,
			quote ? generationPurchase(jobName(spec), quote) : undefined
		);
	}

	// Free and local: no key is needed because a kept body makes no PixelLab request.
	function keepBody() {
		if (!moving.spec || !keep) return;
		const projectId = moving.projectId,
			spec = $state.snapshot(moving.spec),
			reviewed = keep;
		ui.sheet = 'move';
		void keepMoveBody(projectId, spec, reviewed).catch((e) => {
			recoveryError = errorMessage(e);
		});
	}

	let confirmStart = $state.raw<() => void>();
	let customStartAcknowledged = false;
	// The Skeleton V3 offer replays the reviewed move, so its uploaded start frames get the same warning New move gives.
	function generateSkeleton() {
		const projectId = doc.id;
		const offer = skeletonReview;
		if (!offer || !moving.spec) return;
		if (!customStartAcknowledged && Object.keys(offer.review.animation?.references ?? {}).length) {
			confirmStart = () => {
				customStartAcknowledged = true;
				generateSkeleton();
			};
			return;
		}
		const prior = moving.spec;
		const replaceFailed = !!moving.error;
		const confirm = async () => {
			const current = () => doc.id === projectId && moving.spec === prior;
			if (!current()) return;
			const latest = await db.get<StoredProject>('projects', projectId);
			if (!current()) return;
			const fresh =
				latest &&
				!moving.queued.some((entry) => entry.projectId === projectId && entry.spec.id === prior.id)
					? skeletonMoveReview(latest, prior, moving.error, moving.done ? moving.qualityDirs : [])
					: undefined;
			if (!fresh || stableStringify(fresh) !== stableStringify(offer) || tierBlocked(fresh.tier)) {
				toast(message('genCard.estimateFailed'), { tone: 'warning' });
				return;
			}
			const spec = { ...fresh.review, seed: 1 + Math.floor(Math.random() * 1_000_000) };
			reviewingSkeletonFor = null;
			if (replaceFailed) void startMove(projectId, spec);
			else void queueMoves(projectId, [spec]);
			ui.sheet = 'move';
		};
		withKey(
			() =>
				void confirm().catch((error: unknown) =>
					toast(errorMessage(error), { tone: 'warning', error })
				),
			offer.tier,
			generationPurchase(jobName(offer.review), Math.ceil(offer.estimate.gens))
		);
	}
	/** Discards the failed move. New setup and Change start open New move on the failed move's input, Change start with
	 *  Advanced open where its start and end frames are. */
	function leaveFailedMove(close: boolean) {
		const spec = moving.spec;
		const projectId = moving.projectId;
		if (!close && spec) {
			const action = spec.action ?? (spec.replace ? spec.id : '');
			const frameReferences: NonNullable<NonNullable<typeof formDrafts.move>['frameReferences']> =
				{};
			for (const [direction, frames] of Object.entries(spec.animation?.references ?? {}) as [
				DirectionName,
				NonNullable<MoveAnimationOptions['references']>[DirectionName]
			][]) {
				const picked = (kind: 'start' | 'end') => {
					const image = frames?.[kind];
					return (
						image && {
							...image,
							name: t(kind === 'start' ? 'moveSheet.startFrame' : 'moveSheet.endFrame'),
							previewBox: `0 0 ${image.width} ${image.height}`
						}
					);
				};
				const start = picked('start');
				const end = frames?.end === undefined ? undefined : picked('end');
				if (start || end !== undefined)
					frameReferences[direction] = {
						...(start ? { start } : {}),
						...(end === undefined ? {} : { end })
					};
			}
			formDrafts.move = {
				projectId,
				redraw: spec.replace ? spec.id : '',
				...(changeStart ? { advancedOpen: true } : {}),
				action,
				replace: !!spec.replace,
				text: spec.text ?? moveTemplatePrompt(action, spec.animation?.loop),
				frameChoice: spec.animation ? (spec.animation.frameCount ?? null) : spec.frames,
				loop: spec.animation?.loop,
				dirs: [...(spec.dirs ?? [])],
				source:
					spec.startFrom && !spec.startFrom.replacement
						? { clip: spec.startFrom.clip, cell: spec.startFrom.cell }
						: undefined,
				frameReferences,
				// The action New move had chosen, with its own wording, so New setup opens on it again.
				picker:
					spec.animation?.templateAction ??
					rigMoveActions(m?.rig ?? {}).find(
						({ skeleton }) =>
							skeleton &&
							skeleton.body === spec.animation?.skeletonPreset?.body &&
							skeleton.clip === spec.animation?.skeletonPreset?.clip
					)?.id ??
					(spec.action && isAuthoredAction(spec.action) ? spec.action : 'custom'),
				modelChoice: spec.animation?.model ?? 'skeleton-v3',
				animation: {
					model: spec.animation?.model ?? 'skeleton-v3',
					...(spec.animation?.templatePrompt && { templatePrompt: spec.animation.templatePrompt })
				}
			};
		}
		void dismissMove().catch((error) =>
			toast(message('state.couldNotSaveReason', { reason: errorMessage(error) }), {
				error,
				tone: 'danger'
			})
		);
		if (close) {
			if (!moving.spec) ui.sheet = null;
		} else if (doc.id === projectId)
			openNewMove(spec?.replace ? spec.id : '', ui.returnTo === 'clip' ? 'clip' : null);
	}
	// This character's moves waiting their turn behind another character's.
	const waiting = $derived(pendingMoves(doc.id));
</script>

{#snippet foot()}
	{#if progress && moving.done}
		<button
			class="bu-action btn primary"
			data-variant="primary"
			data-trail="move.done"
			onclick={() => {
				void dismissMove();
				ui.sheet = null;
			}}>{t('common.done')}</button
		>
	{:else if repairReview}
		{#if !moving.repairApplied}<button
				class="bu-action btn"
				data-variant="outline"
				disabled={moving.resolvingRepair || queue.role === 'follower'}
				data-trail="move.keepCurrent"
				onclick={() => void resolveRepairReview(false)}>{t('moveSheet.review.keepCurrent')}</button
			>{/if}
		<button
			class="bu-action btn primary"
			data-variant="primary"
			disabled={moving.resolvingRepair ||
				queue.role === 'follower' ||
				(!moving.repairApplied && nothingChosen)}
			data-trail="move.useRepairs"
			onclick={() => void resolveRepairReview(true, keepFailed)}
			>{moving.repairApplied
				? t('moveSheet.review.finish')
				: repairReview.kept
					? redrawing
						? t('moveSheet.review.useFinishedRedraws')
						: t('moveSheet.review.useFinishedRepairs')
					: redrawing
						? t('moveSheet.review.useRedrawn')
						: t('moveSheet.review.useRepaired')}</button
		>
	{:else if progress && moving.error}
		{@const retryMayUseUsd =
			!changeStart && !!retryGens && !tierBlocked(retryTier) && showUsdFunding()}
		{#if retryMayUseUsd}<span class="foot-note" id="move-retry-funding"
				>{t('tierNotice.usdFunding')}</span
			>{/if}
		<div class="recovery-actions">
			<button
				class="bu-action btn plain"
				data-variant="quiet"
				data-trail="move.discard"
				onclick={() => leaveFailedMove(true)}>{t('common.discard')}</button
			>
			<div class="recovery-options">
				{#if !moving.spec?.itemsOnly && ok}
					<button
						class="bu-action btn"
						data-variant="outline"
						data-trail="move.newSetup"
						onclick={() => leaveFailedMove(false)}
						>{t(changeStart ? 'moveSheet.changeStart' : 'moveSheet.newSetup')}</button
					>
				{/if}
				{#if !changeStart}<span class="api-action"
						><button
							class={['bu-action btn', { primary: !freeWayOn }]}
							data-variant={freeWayOn ? 'outline' : 'primary'}
							disabled={!retrySpec ||
								(repriceItemRetry(retrySpec) && !retryGens) ||
								!!retryAccess.error ||
								tierBlocked(retryTier) ||
								paidRunning}
							aria-describedby={tierBlocked(retryTier)
								? 'move-retry-tier'
								: retryMayUseUsd
									? 'move-retry-funding'
									: undefined}
							data-trail="move.retry"
							onclick={generateMoveAgain}
							>{t(
								unusableRegistration
									? 'setup.newRegistration'
									: resumeRegistration
										? 'common.tryAgain'
										: 'common.generateAgain'
							)}{#if retryGens}
								<span class="cost">{t('moves.estimate', { gens: formatNumber(retryGens) })}</span
								>{/if}</button
						></span
					>{/if}
			</div>
		</div>
		<!-- new seed re-rolls body + item poses (R6 P2-7) -->
	{:else if progress}
		<span class="foot-note" id="sheet-exit-note">{t('common.keepsRunning')}</span>
		<button
			class="bu-action btn"
			data-variant="outline"
			data-trail="move.queueAnother"
			onclick={() => openNewMove()}>{t('moveSheet.queueAnother')}</button
		>
	{:else if skeletonReview}
		{@const offer = skeletonReview}
		{@const blocked = tierBlocked(offer.tier)}
		{@const funding = !blocked && showUsdFunding()}
		<span class="foot-note move-cost-note">
			<span>
				{t('moveSheet.checkpoint.initialEstimate', {
					minutes: formatNumber(offer.estimate.minutes)
				})}
			</span>
			{#if funding}<span id="move-skeleton-funding">{t('tierNotice.usdFunding')}</span>{/if}
		</span>
		<span class="api-action move-action">
			<button
				class="bu-action btn primary lg"
				data-variant="primary"
				disabled={(!!settingUp.spec && !settingUp.done && !settingUp.error) || blocked}
				aria-describedby={blocked
					? 'move-action-tier'
					: funding
						? 'move-skeleton-funding'
						: undefined}
				data-trail="move.generate"
				onclick={generateSkeleton}
				><span>
					{t(
						offer.review.replace
							? 'moveSheet.submit.replaceViews'
							: 'moveSheet.checkpoint.generate',
						{
							move: nice(offer.review.id)
						}
					)}
					<span class="cost">
						{t('moves.estimate', { gens: formatNumber(Math.ceil(offer.estimate.gens)) })}
					</span></span
				></button
			></span
		>
	{/if}
{/snippet}

<Sheet
	title={skeletonReview
		? t('moveSheet.skeleton.title')
		: repairReview
			? redrawing
				? t('moveSheet.review.redrawTitle')
				: t('moveSheet.review.repairTitle')
			: progress && moving.spec?.itemMethod === 'grid'
				? moving.spec.fitItem
					? t('itemGeneration.redrawOn', { move: nice(moving.spec.id) })
					: redrawing
						? t('moveSheet.review.redrawProgress')
						: t('moveSheet.titleRepair')
				: progress && moving.spec?.replace
					? t('moveSheet.redraw', { move: nice(moving.spec.id) })
					: progress && moving.spec?.itemsOnly
						? t('moveSheet.itemsTitle', { move: nice(moving.spec.id) })
						: t('moves.add')}
	back={skeletonReview
		? () => (reviewingSkeletonFor = null)
		: ui.returnTo === 'clip'
			? () => (ui.sheet = 'clip')
			: undefined}
	backTo={ui.returnTo === 'clip'
		? displayMove(ui.clip, store.project?.manifest.rig.animations ?? [])
		: undefined}
	onclose={() => (ui.sheet = null)}
	exitNote={progress && !moving.done && !moving.error && !repairReview
		? 'sheet-exit-note'
		: undefined}
	footer={isDemo() || (!ok && !progress) ? undefined : foot}
>
	{#snippet developer()}
		<ApiPeek
			targets={isDemo()
				? []
				: progress
					? [
							{
								scope: 'move-progress',
								label: t('moveSheet.progressLabel'),
								plan:
									moving.spec && !recoveryAccess.error && rec?.id === moving.projectId
										? movePlan(rec, moving.spec)
										: [],
								activityScope: moving.spec?.activityScope
							},
							...(moving.error && !moving.done
								? [{ scope: 'move-retry', label: t('moveSheet.retryLabel'), plan: retryPlan }]
								: [])
						]
					: skeletonReview
						? [
								{
									scope: 'move-add',
									label: t('moveSheet.addLabel'),
									plan: movePlan(rec, { ...skeletonReview.review, seed: undefined })
								}
							]
						: []}
		/>
	{/snippet}

	{#if holder}<p class="bu-notice" data-size="compact" data-tone="neutral">
			<CircleAlert size={14} /><span
				>{moving.repairReview
					? t('moveSheet.review.heldBy', { character: holder })
					: t('moveSheet.heldBy', { move: nice(moving.spec!.id), character: holder })}</span
			><button
				class="bu-action btn sm"
				data-variant="outline"
				data-trail="move.openCharacter"
				onclick={() => void openProject(moving.projectId)}
				>{t('moveSheet.open', { character: holder })}</button
			>
		</p>{/if}
	{#if repairReview && moving.spec}
		<section class="keep-review" aria-label={t('moveSheet.review.compare')}>
			<p>
				{repairReview.clip.out.name} · {nice(moving.spec.id)} · {moving.spec.dirs
					?.map(directionLabel)
					.join(', ') ?? ''}
			</p>
			{#if moving.repairApplied}<p class="small" role="status">
					{t('moveSheet.review.saved')}
				</p>{:else}<p class="small" role="status">
					{redrawing
						? repairReview.findings.length
							? t('moveSheet.review.redrawIssues')
							: t('moveSheet.review.redrawReady')
						: t('moveSheet.review.repairIssues')}
					{t('moveSheet.review.noCost')}
				</p>{/if}
			{#if repairReview.kept && !moving.repairApplied}<p
					class="bu-notice"
					data-size="compact"
					data-tone="warning"
				>
					{displayNestedMessage(
						message('moveSheet.review.stopped', {
							frames: repairReview.kept.map((index) => formatNumber(index + 1)),
							count: repairReview.kept.length,
							n: formatNumber(repairReview.kept.length)
						})
					)}
					{#if repairReview.stoppedBy}{displayNestedMessage(repairReview.stoppedBy)}{/if}
				</p>{/if}
			{#if repairReview.skipped?.length}<p
					class="bu-notice"
					data-size="compact"
					data-tone="neutral"
				>
					<CircleAlert size={14} /><span
						>{t('moveSheet.review.skippedViews', {
							views: repairReview.skipped.map(directionLabel).join(', ')
						})}</span
					>
				</p>{/if}
			{#if repairReview.failed?.length && !moving.repairApplied}<label class="check small">
					<input
						type="checkbox"
						bind:checked={keepFailed}
						disabled={moving.resolvingRepair || queue.role === 'follower'}
					/>
					{t('moveSheet.review.keepFailedViews', {
						views: repairReview.failed.map(directionLabel).join(', ')
					})}
				</label>{/if}
			<div class="repair-pairs">
				{#each repairReview.replacement as frame, index (index)}
					{@const view = repairReview.views?.[index]}
					{@const number = formatNumber((view?.index ?? index) + 1)}
					<div class="repair-pair">
						<span class="small"
							>{view
								? t('moveSheet.review.viewFrame', { view: directionLabel(view.dir), number })
								: t('moveSheet.review.frame', { number })}</span
						>
						<div class="repair-pair-columns">
							{#each [{ img: repairReview.current[index], label: t('moveSheet.review.currentLabel'), frameLabel: t( 'moveSheet.review.currentFrame', { number } ) }, { img: frame, label: redrawing ? t('moveSheet.review.redrawnLabel') : t('moveSheet.review.repairedLabel'), frameLabel: t( redrawing ? 'moveSheet.review.redrawnFrame' : 'moveSheet.review.repairedFrame', { number } ) }] as version (version.label)}
								<div class="keep-view">
									<strong class="small">{version.label}</strong>
									<div class="repair-sprite" style:aspect-ratio={`${frame.w} / ${frame.h}`}>
										<Sprite
											img={version.img}
											k={keepK}
											checker
											fitToBox
											label={version.frameLabel}
										/>
									</div>
								</div>
							{/each}
						</div>
					</div>
				{/each}
			</div>
			{#if repairReview.findings.length}<details class="disclosure">
					<summary><ChevronRight size={14} />{t('moveSheet.review.findings')}</summary>
					<ul>
						{#each repairReview.findings as finding (finding)}<li class="small">
								{displayMessage(plainReasonMessage(finding))}
							</li>{/each}
					</ul>
				</details>{/if}
			{#if moving.error}<ProblemNotice error={moving.error} />{/if}
			{#if queue.role === 'follower'}<p class="bu-notice" data-size="compact" data-tone="neutral">
					{redrawing
						? ownerGuidance(t('moveSheet.review.redrawInManagingTab'))
						: ownerGuidance(t('moveSheet.review.repairInManagingTab'))}
				</p>{/if}
			{#if moving.queued.length}<p class="muted small">
					{t('moveSheet.review.resumesQueue')}
				</p>{/if}
		</section>
	{:else if skeletonReview}
		{@const review = skeletonReview.review}
		<div class="form">
			<p>
				{nice(review.id)} · {choiceLabel('move', 'skeleton-v3')} · {t('moveSheet.framesValue', {
					count: skeletonReview.estimate.frames
				})}
			</p>
			<p class="small">
				{t('common.directions')}: {skeletonReview.affected.map(directionLabel).join(', ')}
			</p>
			{#if review.text}<p class="small">{review.text}</p>{/if}
			{#if review.approvedDirs?.some((dir) => moving.spec?.animation?.references?.[dir]?.end)}
				<p class="small">{t('moveSheet.endFrame')}: {t('moveSheet.endUnavailable')}</p>
			{/if}
			{#if review.replace}<p class="bu-notice" data-size="compact" data-tone="neutral">
					{t('moveSheet.redrawHidesEquipment')}
					{t('moveSheet.redrawOtherMoves')}
				</p>{/if}
			{#if tierBlocked(skeletonReview.tier)}<TierNotice
					id="move-action-tier"
					minimumTier={skeletonReview.tier}
					feature={t('moveSheet.retryFeature')}
				/>{/if}
		</div>
	{:else if progress}
		<div class="form">
			<p style="font-weight:600">
				{jobName(moving.spec!)}{moving.spec?.dirs
					? ` · ${moving.spec.dirs.map(directionLabel).join(', ')}`
					: ''}
			</p>
			{#if moving.spec?.itemMethod === 'grid' || moving.spec?.itemMethod === 'sheet'}<p
					class="muted small"
				>
					{t(
						maskedRedraw
							? 'itemGeneration.maskedRedrawNote'
							: sheetRedraw
								? 'moveSheet.review.redrawNote'
								: 'moveSheet.review.repairNote'
					)}
				</p>{/if}
			<ol class="steps-list">
				{#each steps as s, i (s.id)}
					{@const done = moving.done || i < stepIx}
					<li class:done class:now={!moving.done && i === stepIx}>
						{#if done}<Check size={16} />{:else if i === stepIx && !moving.error}<Ring
								size={18}
							/>{:else}<span class="dot" aria-hidden="true"></span>{/if}
						{s.id === 'items'
							? t(moving.spec?.itemMethod ? 'itemGeneration.redrawing' : 'itemGeneration.reusing')
							: displayMessage(s.label)}{#if !moving.done && i === stepIx && moving.error}<span
								class="muted small">&nbsp;· {t('paidReview.state.failed')}</span
							>{:else if !moving.done && i === stepIx && moving.progress && moving.progress.total > 1}<span
								class="muted num small">&nbsp;{moving.progress.done}/{moving.progress.total}</span
							>{/if}
					</li>
				{/each}
			</ol>
			<!-- The paid review names each stopped view's reason under its frames; the summary shows only a reason it does not. -->
			{#if moving.error && !errorInReview}<ProblemNotice error={moving.error} kind={failedKind} />
				{#if failedKind === 'unfinished' && failedRecord?.gens && !failedRecord.costUnknown}<p
						class="muted small"
					>
						{t('moveSheet.charged', {
							cost: t('generationDetails.gens', {
								value: formatNumber(failedRecord.gens, { maximumFractionDigits: 2 })
							})
						})}
					</p>{/if}{/if}
			{#if moving.error && registrationReceipt?.gens && registrationReceipt.id !== failedRecord?.id}
				<p class="muted small">
					{t('paidReview.spent', { gens: formatNumber(registrationReceipt.gens) })}
				</p>
			{/if}
			{#if moving.error && unusableRegistration}
				<p class="muted small">{t('moveSheet.registrationStopped')}</p>
			{/if}
			{#if moving.error}
				{#if retryAccess.error || recoveryAccess.error}<p
						class="bu-notice"
						data-size="compact"
						data-tone="warning"
						role="status"
					>
						{retryAccess.error || recoveryAccess.error}
					</p>{/if}
				{#if retryTier || recoveryTier}<TierNotice
						id="move-retry-tier"
						minimumTier={Math.max(retryTier, recoveryTier)}
						feature={t('moveSheet.retryFeature')}
					/>{/if}{/if}
			{#if savedItemFrames}<p class="muted small">
					{t('moveSheet.savedFramesNote')}
				</p>
				{#if moving.error && !moving.done && !recoveryAccess.error}<button
						class="bu-action btn primary frame-recovery-action"
						data-variant="primary"
						data-trail="move.useSaved"
						onclick={() =>
							moving.spec &&
							void startMove(moving.projectId, {
								...$state.snapshot(moving.spec),
								reuseItemFrames: true
							})}>{t('moveSheet.useSaved')}</button
					>{/if}{/if}
			{#if recoveryChecking}<p class="muted small" role="status">
					{t('moveSheet.checkingCached')}
				</p>{/if}
			{#if visiblePaidReview && moving.spec && (visiblePaidReview.options.length || visiblePaidReview.views.some((view) => view.state !== 'ready'))}<PaidReview
					review={visiblePaidReview}
					name={nice(moving.spec.id)}
					onchoose={choosePaid}
				/>{/if}
			{#if recoveryUnavailable.length}<p class="bu-notice" data-size="compact" data-tone="neutral">
					{recoveryUnavailable.map(displayNestedMessage).join(' ')}
				</p>{/if}
			{#if ownQueued.length}<p class="muted small">
					{t(moving.error ? 'moveSheet.queuedNextRetry' : 'moveSheet.queuedNext', {
						moves: ownQueued.map((q) => jobName(q.spec)).join(', ')
					})}
				</p>{/if}
			{#if keep && moving.spec}
				<section class="keep-review" aria-label={t('moveSheet.keepReview')}>
					<p class="small">
						{t('moveSheet.keepNote')}
					</p>
					{#if moving.spec.items.length}<p class="small">
							{t('moveSheet.keepItemsNote')}
						</p>{/if}
					{#if moving.spec.replace}<p class="small">
							{t('moveSheet.keepReplaceNote')}
						</p>{/if}
					{#each keep.directions as view (view.dir)}
						<div class="keep-view">
							<span class="small" style="font-weight:600">{directionLabel(view.dir)}</span>
							<div class="keep-frames">
								{#each view.frames as frame, i (i)}<Sprite
										img={frame}
										k={keepK}
										checker
										label={t('moveSheet.frameLabel', {
											move: nice(moving.spec.id),
											direction: directionLabel(view.dir),
											number: i + 1
										})}
									/>{/each}
							</div>
							{#each view.warnings as warning (warning)}<p
									class="bu-notice"
									data-size="compact"
									data-tone="warning"
								>
									<CircleAlert size={14} />{bodyQualityNote(warning, t, directionLabel, nice)}
								</p>{/each}
						</div>
					{/each}
					{#if moving.error && !moving.done}<button
							class="bu-action btn primary frame-recovery-action"
							data-variant="primary"
							data-trail="move.keepFrames"
							onclick={keepBody}>{t('moveSheet.keepFrames')}</button
						>{/if}
				</section>
			{/if}
			{#if recovery}
				<p id="move-recovery-cost" class="bu-notice" data-size="compact" data-tone="warning">
					{[
						t('moveSheet.recovery.reuse'),
						recovery.checks
							? t('moveSheet.recovery.checks', {
									count: recovery.checks,
									gens: decimal(recovery.gens),
									usd: usd(recovery.usd)
								})
							: t('moveSheet.recovery.noRequests'),
						recovery.equipment?.gens
							? t('moveSheet.recovery.items', {
									gens: formatNumber(recovery.equipment.gens)
								})
							: '',
						(recovery.gens || recovery.equipment?.gens) &&
						!tierBlocked(recovery.equipment?.tier ?? 0) &&
						showUsdFunding()
							? t('tierNotice.usdFunding')
							: ''
					]
						.filter(Boolean)
						.join(' ')}
				</p>
				{#if moving.error && !moving.done}<button
						class="bu-action btn primary frame-recovery-action"
						data-variant="primary"
						disabled={tierBlocked(recovery.equipment?.tier ?? 0)}
						aria-describedby={tierBlocked(recovery.equipment?.tier ?? 0)
							? 'move-recovery-cost move-retry-tier'
							: 'move-recovery-cost'}
						data-trail="move.retryChecks"
						onclick={() => continueRecovery(recovery, retryMoveMeasurements)}
						>{recovery.checks ? t('moveSheet.retryChecks') : t('moveSheet.reuseCached')}</button
					>{/if}
			{/if}
			{#if colorRepair}
				<p id="move-color-recovery-cost" class="bu-notice" data-size="compact" data-tone="warning">
					{[
						t('moveSheet.color.match', {
							pixels: t('moveSheet.color.pixels', { count: colorRepair.changedPixels }),
							frames: t('moveSheet.color.frames', {
								count: colorRepair.changedFrames,
								directions: colorRepair.directions.map(directionLabel).join(', ')
							})
						}),
						t('moveSheet.color.recheck', {
							count: colorRepair.checks,
							gens: decimal(colorRepair.gens),
							usd: usd(colorRepair.usd)
						}),
						colorRepair.itemGens
							? t('moveSheet.color.items', {
									gens: formatNumber(colorRepair.itemGens)
								})
							: '',
						t('moveSheet.color.kept'),
						(colorRepair.gens || colorRepair.itemGens) &&
						!tierBlocked(colorRepair.equipment?.tier ?? 0) &&
						showUsdFunding()
							? t('tierNotice.usdFunding')
							: ''
					]
						.filter(Boolean)
						.join(' ')}
				</p>
				{#if moving.error && !moving.done}<button
						class="bu-action btn primary frame-recovery-action"
						data-variant="primary"
						disabled={tierBlocked(colorRepair.equipment?.tier ?? 0)}
						aria-describedby={tierBlocked(colorRepair.equipment?.tier ?? 0)
							? 'move-color-recovery-cost move-retry-tier'
							: 'move-color-recovery-cost'}
						data-trail="move.matchColors"
						onclick={() => continueRecovery(colorRepair, matchMoveBodyColors)}
						>{t('moveSheet.matchColors')}</button
					>{/if}
			{/if}
			{#if recoveryError}<ProblemNotice error={recoveryError} />{/if}
			{#if paidUnread}<p class="bu-notice" data-size="compact" data-tone="warning">
					{t('paidReview.loadFailed')}
				</p>
				<button
					class="bu-action"
					type="button"
					data-variant="quiet"
					data-trail="move.retryPaidRead"
					onclick={() => paidReads++}>{t('common.tryAgain')}</button
				>{/if}
			{#each moving.warnings as warning (warning)}<p
					class="bu-notice"
					data-size="compact"
					data-tone="warning"
				>
					<CircleAlert size={14} />{bodyQualityNote(warning, t, directionLabel, nice)}
				</p>{/each}
			{#if skeletonOffer && !tierBlocked(skeletonOffer.tier)}
				<p class="bu-notice" data-size="compact" data-tone="neutral">
					<span>{t('moveSheet.skeleton.hint')}</span>
					<button
						class="bu-action btn sm"
						data-variant="outline"
						data-trail="move.skeletonReview"
						onclick={() => (reviewingSkeletonFor = moving.spec)}
					>
						{t('moveSheet.skeleton.title')}
						<span class="cost">
							{t('moves.estimate', {
								gens: formatNumber(Math.ceil(skeletonOffer.estimate.gens))
							})}
						</span>
						<SurfaceChevron />
					</button>
				</p>
			{/if}
		</div>
	{:else if waiting.length}
		<!-- This character's moves wait for another character's move: what runs next, and nothing to set up here. -->
		<div class="form">
			{#each waiting as spec (spec.id)}<p style="font-weight:600">{jobName(spec)}</p>{/each}
			<p class="muted small">{t('moveSheet.waitsForCurrent')}</p>
		</div>
	{/if}
</Sheet>

{#if confirmStart}
	<ConfirmDialog
		title={t('moveSheet.customStartTitle')}
		action={t('moveSheet.customStartContinue')}
		cancel={t('moveSheet.customStartKeep')}
		oncancel={() => (confirmStart = undefined)}
		onconfirm={() => {
			const accept = confirmStart;
			confirmStart = undefined;
			accept?.();
		}}
	>
		<p>{t('moveSheet.customStartWarning')}</p>
	</ConfirmDialog>
{/if}

<style>
	.move-cost-note {
		display: grid;
		gap: 2px;
	}
	.frame-recovery-action {
		align-self: flex-start;
		justify-self: start;
	}
	.move-action > .btn {
		white-space: normal;
		height: auto;
		min-height: var(--ctl-h);
	}
	.keep-review {
		display: grid;
		gap: 8px;
	}
	.keep-view {
		display: grid;
		gap: 4px;
	}
	.keep-frames {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.repair-pairs {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr));
		gap: 12px;
	}
	.repair-pair,
	.repair-pair-columns {
		display: grid;
		gap: 6px;
	}
	.repair-pair-columns {
		grid-template-columns: repeat(2, minmax(0, 1fr));
		align-items: end;
	}
	.repair-sprite {
		width: 100%;
		max-width: 192px;
		min-width: 0;
	}
</style>
