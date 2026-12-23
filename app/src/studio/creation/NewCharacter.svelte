<script lang="ts">
	// New character, a creation screen on Characters' stage: Describe, Game view, Body and Advanced on one page, and the
	// receipt naming the choices that are hard to change later. The stage shows the unborn subject (experience.unborn).
	// After paying, the attempt's progress, recovery and result stay on this screen until it is left; leaving detaches
	// them (endCreatePresentation) and the run carries on in the Characters list. The input is kept in
	// formDrafts.character when the screen is left and restored when it opens again, unless an attempt is shown then.
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { formatNumber, getLocale, t, type WhisperKey } from 'whisper-i18n/svelte';
	import { Ring, SegmentedControl } from '@shilo/bronze-ui/svelte';
	import CreationPanel from './CreationPanel.svelte';
	import CreationName from './CreationName.svelte';
	import PaidAction from './PaidAction.svelte';
	import type { CreationSection } from './creationPanel.ts';
	import { characterRecap, type RecapTarget } from './characterRecap.ts';
	import { afterRiskAnswer } from '../storageRisk.svelte.ts';
	import { formatList } from '../displayDirectionProblem.ts';
	import ModelPicker from '../ModelPicker.svelte';
	import Help from '../Help.svelte';
	import ReferenceField from '../ReferenceField.svelte';
	import DirectionCompass from '../DirectionCompass.svelte';
	import PromptField from '../PromptField.svelte';
	import PromptSuggestions from '../PromptSuggestions.svelte';
	import TierNotice from '../TierNotice.svelte';
	import PaidReview from '../PaidReview.svelte';
	import ProblemNotice from '../ProblemNotice.svelte';
	import CharacterActions from '../CharacterActions.svelte';
	import Sprite from '../Sprite.svelte';
	import { default as ApiPeek } from '../ApiPeek.svelte';
	import { promptSuggestions } from '../promptSuggestions.svelte.ts';
	import {
		PICKERS,
		characterPrices,
		choiceLabel,
		modelName,
		pickerOption
	} from '../modelPickers.ts';
	import { characterEnhanceInput, enhancedDetails } from '../enhanceCharacter.ts';
	import type { EnhanceSpec } from '../promptEnhance.ts';
	import { createPlan } from '../apiPlans.ts';
	import { formDrafts } from '../formDrafts.ts';
	import { drawNewCharacter } from '../drawing.svelte.ts';
	import {
		cancelCreatorDraftPublication,
		clearCreatorDraft,
		readCreatorDraft,
		readCreatorReference,
		replaceCreatorDraft,
		saveCreatorDraft,
		savedCreatorDraft,
		showCreatorDraft,
		waitingCreatorDraft
	} from '../creatorDraft.ts';
	import ConfirmDialog from '../ConfirmDialog.svelte';
	import { characterDraftWithDefaults, openingCreationSettings } from '../creationSettings.ts';
	import { GENERATION_RECOMMENDATION, tierDecision } from '../../lib/pixellab/plans.ts';
	import { app, showUsdFunding } from '../../lib/app.svelte.ts';
	import { routes } from '../../lib/pixellab/routes.ts';
	import { queue } from '../../lib/pixellab/queue.ts';
	import { composeCell } from '../../lib/compose/compose.ts';
	import { loadProject } from '../../lib/store/project.ts';
	import type { Project } from '../../lib/store/manifest.ts';
	import type { ClipQa } from '../../lib/rig/clips.ts';
	import { isHorizontalFacing, sideFacingAvailable } from '../../lib/rig/sideFacing.ts';
	import type { DirectionName } from '../../lib/rig/rig.ts';
	import { contextMenu } from '../../lib/input/contextMenu.ts';
	import {
		createMinimumTier,
		reviewCreateResults,
		type CreatePaidOption,
		type CreatePaidReview,
		type CreateSpec
	} from '../create.ts';
	import { estimate } from '../movePricing.ts';
	import {
		autoFrame,
		BODY_SIZES,
		BODY_STEP,
		bodyErrors,
		bodyTypeOf,
		CREATE_STEPS,
		characterReference,
		characterReferenceIssue,
		DETAILS,
		draftChanged,
		draftErrors,
		draftFromSpec,
		facingOf,
		freshSeed,
		HUMANOID_TRAITS,
		isNudeBase,
		MODEL_IDS,
		modelOf,
		OUTLINES,
		PRESETS,
		presetOf,
		readPrompt,
		setPreset,
		sideFacingAngleOf,
		styleOf,
		toggleDirection,
		toggleMirror,
		TRAITS,
		TRAIT_KEYS,
		UNSET,
		validBodySize,
		writeBodyType,
		writeDetails,
		writeNudeBase,
		writeTrait,
		type BodyType,
		type CharacterDraft,
		type CharacterModel,
		type Trait
	} from '../characterConfig.ts';
	import { baseClothesIn, setupWarningNote as plain, nameFrom } from '../model.ts';
	import { creatingCharacter, customize, experience } from '../experience/state.svelte.ts';
	import {
		createPresentation,
		creates,
		doc,
		discardCreate,
		endCreatePresentation,
		generationPurchase,
		leaveCreation,
		openProject,
		startCreate,
		studioRetrySpec,
		createRetrySpec,
		toast,
		withKey
	} from '../state.svelte.ts';
	import { Check, Compass, Info, TriangleAlert } from '../icons.ts';
	import {
		displayDirection,
		displayDirectionInSentence,
		displayDirectionShort
	} from '../displayDirection.ts';
	import { displayDirection } from '../displayDirection.ts';
	import { displayMove } from '../displayMove.ts';
	import { displayError, displayMessage } from '../../lib/i18n.ts';
	import { PreflightWarning, errorText, message, type Message } from '../../lib/message.ts';
	import { isSubmitShortcut } from '../submitShortcut.ts';
	import { POLICY_TEXT } from '../../lib/pixellab/client.ts';

	let { compact }: { compact: boolean } = $props();

	const formId = $props.id();
	// The saved starting choices (Settings > Creation), not the newest character's: what an untouched draft holds.
	const defaults = characterDraftWithDefaults(openingCreationSettings('characters'));
	// A parked draft, else the one saved on this device (creatorDraft.ts), comes back only into the form; an attempt shown on
	// opening keeps it waiting, untouched, until the form shows.
	let behindAttempt = untrack(() => !!createPresentation.id);
	let referenceRestore = 0;
	let restoringReference = $state(false);
	let savingReference = $state(false);
	let referenceSaveFailed = $state(false);
	let referenceSave: Promise<boolean> | undefined;
	let savingSetup = false;

	function cancelReferenceRestore() {
		referenceRestore++;
		restoringReference = false;
	}

	/** The draft kept for this session, else the one saved on this device. */
	function restoreDraft() {
		const kept = formDrafts.character;
		if (kept) showCreatorDraft(kept);
		const draft = kept ?? readCreatorDraft();
		const restored = draft?.referenceMissing && readCreatorReference(draft.referenceId);
		if (restored) {
			const request = ++referenceRestore;
			restoringReference = true;
			void restored.then((reference) => {
				if (closed || createPresentation.id || request !== referenceRestore) return;
				restoringReference = false;
				if (reference && d.referenceMissing && !d.reference) {
					d.reference = reference;
					d.referenceMissing = undefined;
				}
			});
		}
		return draft;
	}
	const parked = behindAttempt ? undefined : restoreDraft();
	if (!behindAttempt) formDrafts.character = undefined;
	let d = $state<CharacterDraft>(parked ?? structuredClone(defaults));
	const creating = $derived(creates.find((run) => run.id === createPresentation.id));
	// Text, choices or an image worth keeping.
	const changed = $derived(draftChanged(d, defaults));

	let closed = false;
	/** The text belongs to the attempt that shows, not to an unsent draft. */
	let submitted = false;
	/** The form shows, not an attempt. */
	let form = false;
	/** The form Edit setup opens: what the attempt was made from. */
	let setup: CharacterDraft | undefined;
	// Discarding an attempt shows the form for a moment before the screen leaves.
	let discardingAttempt = false;
	// The draft is saved as it is typed, since closing the window leaves no time. startCreate clears it once the attempt
	// itself is saved, so the form never invites buying the same character twice.
	$effect(() => {
		form = !creating && !discardingAttempt;
		if (!form) {
			cancelReferenceRestore();
			return;
		}
		submitted = false;
		if (setup) d = setup;
		else if (behindAttempt) d = restoreDraft() ?? d;
		if (setup || behindAttempt) customDirections = !presetOf(d);
		setup = undefined;
		behindAttempt = false;
		formDrafts.character = undefined;
		if (changed) {
			const pending = (referenceSave = saveCreatorDraft($state.snapshot(d)));
			savingReference = !!pending;
			if (pending)
				void pending.then((saved) => {
					if (referenceSave !== pending) return;
					savingReference = false;
					referenceSaveFailed = !saved;
				});
		} else clearCreatorDraft();
	});
	onDestroy(() => {
		closed = true;
		cancelCreatorDraftPublication();
		// Kept for this session, as every creation screen's input is, unless an attempt took it. The copy saved on this device
		// is for a reload or a closed window while the screen is open, so after leaving, a reload opens the saved starting
		// choices again. Behind an attempt, an unsent draft waits untouched.
		if (form && !submitted) {
			if (changed) formDrafts.character = $state.snapshot(d);
			clearCreatorDraft();
		} else if (!form && changed && !submitted) formDrafts.character ??= $state.snapshot(d);
		endCreatePresentation();
	});
	/** The unsent draft that opening an attempt's setup would replace ('' is none), here or in another tab. */
	function waitingDraft() {
		const here = changed && !submitted ? $state.snapshot(d) : formDrafts.character;
		const saved = waitingCreatorDraft();
		return here || (saved && saved !== creating?.draft?.saved) ? JSON.stringify([here, saved]) : '';
	}
	/** Edit setup's question about the draft it names. */
	let replacing = $state<{ draft: string; newer: boolean }>();
	async function editSetup() {
		if (!creating || savingSetup) return;
		const run = creating,
			waiting = waitingDraft();
		if (waiting && waiting !== replacing?.draft) {
			replacing = { draft: waiting, newer: !!replacing };
			return;
		}
		replacing = undefined;
		const made = run.draft;
		const next = $state.snapshot(made?.setup) ?? draftFromSpec($state.snapshot(run.spec));
		if (next.reference) delete next.referenceId;
		// The setup is saved before its attempt goes, so a failure or a closed window leaves at least one of them.
		savingSetup = true;
		const restore = await replaceCreatorDraft(next).finally(() => (savingSetup = false));
		if (closed || creating?.id !== run.id) {
			if (typeof restore === 'function') restore();
			return;
		}
		if (restore === 'changed') {
			const newer = waitingDraft();
			if (newer) replacing = { draft: newer, newer: true };
			return;
		}
		setup = next;
		if (!restore) {
			// No room to save it: the form still opens, and the stopped attempt stays in Activity.
			createPresentation.id = '';
			return;
		}
		// The draft it replaced goes at once: closing during the deletion must not bring it back over what is saved by then.
		const replaced = { parked: formDrafts.character, submitted };
		formDrafts.character = undefined;
		submitted = true;
		// Discarding also clears the draft an attempt was made from, which may equal the one just saved.
		run.draft = undefined;
		if (await discardCreate(run.id)) return;
		run.draft = made;
		setup = undefined;
		restore();
		if (closed) return;
		formDrafts.character = replaced.parked;
		submitted = replaced.submitted;
	}
	// With a mouse or trackpad the form opens ready to type its description; on touch the title keeps focus (the panel's
	// default), so no keyboard covers the stage on arrival. A short panel keeps it too: typing there collapses the form.
	onMount(() => {
		if (untrack(() => creating || compact) || !matchMedia('(pointer: fine)').matches) return;
		void tick().then(() =>
			document.getElementById(`${formId}-details`)?.focus({ preventScroll: true })
		);
	});

	// Trait, preset, model and style values are prompt and draft data; only their displayed names are translated.
	const TRAIT_TEXT: Record<Trait, { label: WhisperKey; help: WhisperKey }> = {
		kind: { label: 'create.form.traits.kind.label', help: 'create.form.traits.kind.help' },
		build: { label: 'create.form.traits.build.label', help: 'create.form.traits.build.help' },
		proportions: {
			label: 'create.form.traits.proportions.label',
			help: 'create.form.traits.proportions.help'
		},
		skin: { label: 'create.form.traits.skin.label', help: 'create.form.traits.skin.help' }
	};
	const OPTION_TEXT: Record<string, WhisperKey> = {
		Human: 'create.form.traitOptions.human',
		Elf: 'create.form.traitOptions.elf',
		Dwarf: 'create.form.traitOptions.dwarf',
		Orc: 'create.form.traitOptions.orc',
		Undead: 'create.form.traitOptions.undead',
		Slender: 'create.form.traitOptions.slender',
		Broad: 'create.form.traitOptions.broad',
		Muscular: 'create.form.traitOptions.muscular',
		Rounded: 'create.form.traitOptions.rounded',
		Natural: 'create.form.traitOptions.natural',
		Chibi: 'create.form.traitOptions.chibi',
		'Deep brown': 'create.form.traitOptions.deepBrown',
		Brown: 'create.form.traitOptions.brown',
		Tan: 'create.form.traitOptions.tan',
		'Light tan': 'create.form.traitOptions.lightTan',
		Light: 'create.form.traitOptions.light',
		Pale: 'create.form.traitOptions.pale'
	};
	const optionText = (option: string) => (OPTION_TEXT[option] ? t(OPTION_TEXT[option]) : option);
	const PRESET_TEXT: Record<string, WhisperKey> = {
		eight: 'create.form.presets.eight',
		four: 'create.form.presets.four',
		diagonal: 'create.form.presets.diagonal',
		side: 'create.form.presets.side',
		unique: 'create.form.presets.unique'
	};
	const CAMERAS = [
		{ view: 'low top-down', label: 'create.form.cameras.low', angle: 32 },
		{ view: 'high top-down', label: 'create.form.cameras.high', angle: 62 },
		{ view: 'side', label: 'create.form.cameras.side', angle: 0 }
	] as const satisfies readonly {
		view: CharacterDraft['view'];
		label: WhisperKey;
		angle: number;
	}[];
	const OUTLINE_TEXT: Record<string, WhisperKey> = {
		'single color outline': 'generationDetails.outline.colored',
		'selective outline': 'generationDetails.outline.selective',
		lineless: 'generationDetails.outline.none'
	};
	const DETAIL_TEXT: Record<string, WhisperKey> = {
		'low detail': 'generationDetails.detail.low',
		'highly detailed': 'generationDetails.detail.high'
	};
	const styleText = (keys: Record<string, WhisperKey>, value: string, fallback: string) =>
		keys[value] ? t(keys[value]) : fallback;

	let detailsField = $state<PromptField>();
	let promptField = $state<PromptField>();
	let bodyInput = $state<HTMLInputElement>();
	let frameInput = $state<HTMLInputElement>();
	let panel = $state<CreationPanel>();
	let enhancing = $state(false);
	let referenceLoading = $state(false);
	const referenceBusy = $derived(referenceLoading || restoringReference || savingReference);
	let note = $state<Message | string>('');
	// Advanced starts open when a restored draft already changed something there, so no choice is hidden.
	let advancedOpen = $state(
		untrack(
			() => !!(d.seed || (d.model && d.model !== 'v3') || d.outline || d.detail || d.auto === false)
		)
	);

	const modelId = $derived(
		MODEL_IDS.includes(d.model as CharacterModel) ? (d.model as CharacterModel) : 'v3'
	);
	// The selected model's limits (MODELS in characterConfig.ts) decide which controls show and what they accept.
	const model = $derived(modelOf(d.model));
	const frame = $derived(d.auto && Number.isFinite(d.body) ? autoFrame(d.body!) : d.frame);
	const bodyErrorValue = $derived(bodyErrors(d.body, d.model)[0]);
	const bodyError = $derived(bodyErrorValue ? displayError(bodyErrorValue) : '');
	const sizePreset = $derived(
		BODY_SIZES.find((size) => size === d.bodyPreset && size === d.body && !bodyError) ?? null
	);
	// A model this draft's size or picture breaks says what to change; it stays selectable so the draft can follow it.
	const unfitModels = $derived(
		Object.fromEntries(
			PICKERS.character.options.flatMap(({ id }) => {
				if (!Number.isFinite(d.body) || !d.body) return [];
				const issue =
					bodyErrors(d.body, id)[0] ?? characterReferenceIssue(d.reference, id, frame, d.body);
				return issue ? [[id, displayError(issue)]] : [];
			})
		)
	);
	const referenceMax = $derived(
		Math.min(
			characterReference[modelId].max,
			(modelId === 'pro-flash' || modelId === 'standard') && d.body && !bodyError
				? d.body
				: modelId === 'v3' && frame && Number.isInteger(frame) && frame >= 32
					? frame
					: Infinity
		)
	);
	const preset = $derived(presetOf(d));
	// Matching a preset while editing must not dismiss the compass.
	let customDirections = $state(untrack(() => !presetOf(d)));
	const sideFacing = $derived(
		sideFacingAvailable(d.view, d.selected)
			? d.selected.find((dir) => isHorizontalFacing(dir) && !d.mirrors[dir])
			: undefined
	);
	const facingAngle = $derived(d.sideFacingAngle ?? 0);
	const facingAngleOptions = [
		{ angle: 0, label: 'create.form.facingAngle.profile' },
		{ angle: 22.5, label: 'create.form.facingAngle.slight' },
		{ angle: 45, label: 'create.form.facingAngle.threeQuarter' }
	] as const;
	let promoted = $state<DirectionName | undefined>();
	const announcement = $derived(
		promoted ? t('create.form.ownView', { direction: displayDirectionShort(promoted) }) : ''
	);

	// Both fields enhance the whole appearance: Details sends the full prompt and keeps only the prose it gets back.
	const promptSpec = $derived.by((): Extract<EnhanceSpec, { kind: 'character' }> => {
		const { description: _description, ...input } = characterEnhanceInput(d);
		return { kind: 'character', input };
	});
	const detailsSpec = $derived<EnhanceSpec>({ ...promptSpec, description: d.prompt });
	const enhanceBlocked = $derived(referenceBusy || !!bodyError || d.prompt.length > 2000);
	const enhanceScope = `enhance:${crypto.randomUUID()}`;
	function edited() {
		note = '';
	}
	function details(value: string) {
		edited();
		writeDetails(d, value);
	}
	function trait(key: Trait, value: string) {
		edited();
		detailsField?.clearUndo();
		writeTrait(d, key, value);
	}
	/** Enhance without a key: Connect opens over this screen, and the enhancement that asked for it runs once connected. */
	function connectEnhance(target: 'details' | 'prompt') {
		withKey(
			() => void tick().then(() => (target === 'details' ? detailsField : promptField)?.enhance()),
			0,
			generationPurchase(`${t('create.form.enhance')} · ${formSpec.name}`, 0.05)
		);
	}

	const issues = $derived(draftErrors(d));
	// Fit warnings never block: Create becomes Create anyway, which records the accepted warnings with the attempt. The
	// warning stays in view beside the action, so it is read before paying.
	const warnings = $derived(issues.filter((issue) => issue instanceof PreflightWarning));
	const accepted = $derived(warnings.map((issue) => (issue as PreflightWarning).id));
	const errors = $derived(issues.filter((issue) => !(issue instanceof PreflightWarning)));
	const reference = $derived(d.reference);
	const lookIdeas = $derived(promptSuggestions('character.look'));
	// An idea describes a look, so its words name nobody ("freckles across the nose").
	const describesWho = $derived(
		!!d.details.trim() && !lookIdeas.some((idea) => idea.prompt.trim() === d.details.trim())
	);
	const suggestedName = $derived(
		describesWho ? nameFrom(d.details) : t('creationSettings.character')
	);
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
		name: d.name.trim() || suggestedName,
		...(!d.name.trim() && !describesWho && { unnamed: true }),
		seed: d.seed ? Number(d.seed) : 0,
		size: d.body || 0,
		frame,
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
	const gensRange = $derived(displayMessage(cost));

	// What blocks Create, its section, and the control pressing Create moves focus to.
	type Blocker = { text: string; section: string; field: () => HTMLElement | null };
	// A draft that lost its image would buy a different character, so the person adds it again or gives it up.
	const imageMissing = $derived(!restoringReference && !!d.referenceMissing && !d.reference);
	const referenceButton = () =>
		document.querySelector<HTMLElement>(`#${CSS.escape(formId)}-reference button`);
	const blocker = $derived.by((): Blocker | undefined => {
		if (imageMissing)
			return {
				text: t('create.form.reference.chooseAgain'),
				section: 'describe',
				field: referenceButton
			};
		const error = errors[0];
		// A plan below what this setup needs blocks it in the receipt, pointing at the choice that raised the need.
		if (!error)
			return tierBlocked
				? {
						text: t('tierNotice.requiredTitle', { tier: minimumTier }),
						section: 'game',
						field: () => checked('facing-angle')
					}
				: undefined;
		const key = error.translation.key;
		const text =
			key === 'create.config.errors.promptRequired'
				? t('create.sheet.describeFirst')
				: displayError(error);
		const byId = (id: string) => () => document.getElementById(`${formId}-${id}`);
		if (
			key === 'create.config.errors.promptRequired' ||
			key === 'create.config.errors.promptLength'
		)
			return { text, section: 'describe', field: byId('details') };
		if (key === 'create.config.errors.seed')
			return { text, section: 'advanced', field: byId('seed') };
		if (key === 'create.config.errors.frameRange' || key === 'create.config.errors.frameRoom')
			return { text, section: 'advanced', field: byId('frame') };
		if (key.startsWith('create.config.errors.body'))
			return { text, section: 'game', field: () => bodyInput ?? null };
		if (key.startsWith('create.form.reference'))
			return {
				text,
				section: 'describe',
				field: referenceButton
			};
		return { text, section: 'game', field: firstFacing };
	});
	/** Brings a control into view and focus, opening Advanced first when it is there, so it exists to be found. */
	async function show(section: string, field: () => HTMLElement | null) {
		if (section === 'advanced' && !advancedOpen) {
			advancedOpen = true;
			await tick();
		}
		void panel?.jump(section, field());
	}
	const showBlocker = () => blocker && show(blocker.section, blocker.field);
	function firstFacing() {
		return document.querySelector<HTMLElement>(`#${CSS.escape(formId)}-facings button`);
	}
	/** A recap value leads to its checked choice, or to the custom facings. */
	const showChoice = (target: RecapTarget) =>
		target === 'facings' ? show('game', firstFacing) : show('game', () => checked(target));
	/** A choice group's checked control, else its first: where a recap value or a blocker moves focus. */
	function checked(group: string) {
		const scope = `#${CSS.escape(formId)}-${group}`;
		return (
			document.querySelector<HTMLElement>(`${scope} :is([aria-checked=true], input:checked)`) ??
			document.querySelector<HTMLElement>(`${scope} :is([role=radio], input[type=radio])`)
		);
	}

	function press() {
		if (creating || imageMissing || errors.length || enhancing || referenceBusy || tierBlocked)
			return;
		const approved = formSpec;
		const draft = { setup: $state.snapshot(d), saved: savedCreatorDraft() };
		const spec = {
			...$state.snapshot(approved),
			seed: d.seed ? Number(d.seed) : freshSeed(),
			...(accepted.length ? { acceptedWarnings: [...accepted] } : {})
		};
		// Connect opens over this screen and creates with this scope and price once connected; canceling it keeps the input.
		withKey(
			() => {
				if (closed || submitted || creating) return;
				if (formSpec !== approved || referenceBusy || enhancing) {
					toast(message('stateGeneration.changed'), { tone: 'warning', report: false });
					return;
				}
				afterRiskAnswer(() => {
					if (closed || submitted || creating) return;
					submitted = true;
					formDrafts.character = undefined;
					void startCreate(spec, draft);
				});
			},
			createMinimumTier(spec),
			{
				name: spec.name,
				estimate: cost,
				scope: purchaseScope(spec),
				includesReference: !!spec.reference
			}
		);
	}

	// What the stage stands: the attempt being made, else the draft.
	$effect(() => {
		const spec = creating?.spec;
		const subject = spec ?? formSpec;
		const body = spec ? spec.size : d.body && validBodySize(d.body, d.model) ? d.body : 64;
		const view = spec ? spec.view : d.view;
		const facings = spec
			? spec.directions.map(({ id, mirrorOf }) => ({ id, mirrored: !!mirrorOf }))
			: facingOf(d).map(({ id, mirrorOf }) => ({ id, mirrored: !!mirrorOf }));
		const angle = spec ? (spec.sideFacingAngle ?? 0) : facingAngle;
		const turned = facings.find(({ id, mirrored }) => !mirrored && isHorizontalFacing(id))?.id;
		const art = spec ? spec.reference : d.reference;
		experience.unborn = {
			body,
			view: view ?? 'low top-down',
			frame: (spec ? spec.frame : frame) || autoFrame(body),
			frameGuide: !spec,
			facings,
			...(view === 'side' &&
			sideFacingAvailable(
				view,
				facings.map(({ id }) => id)
			) &&
			(turned === 'east' || turned === 'west')
				? {
						side: {
							direction: turned,
							angle,
							label: t(
								facingAngleOptions.find((option) => option.angle === angle)?.label ??
									'create.form.facingAngle.profile'
							)
						}
					}
				: {}),
			...((spec ?? d).bodyType === 'four-legged' && { fourLegged: true }),
			...(art
				? {
						reference: {
							url: `data:image/png;base64,${art.base64}`,
							width: art.width,
							height: art.height
						}
					}
				: {}),
			...(made ? { made } : {}),
			name: subject.unnamed ? '' : subject.name
		};
	});
	// Once Ready, the stage shows the made character standing (south, else its first facing) in place of the mannequin.
	const made = $derived.by(() => {
		if (!creating?.projectId || !result) return;
		const { rig } = result.manifest;
		const move = rig.animations.find((x) => x.id === 'walk') ?? rig.animations[0];
		const facing = rig.directions.find(({ id }) => id === 'south') ?? rig.directions[0];
		return move && facing
			? composeCell(result, {}, move.id, facing.id, move.frames[0].cell)
			: undefined;
	});

	/** What the price buys, said beside it on every receipt: a Four-legged body, a model other than the default, and the
	 *  drawing. */
	const buys = (model: CharacterModel, fourLegged: boolean) => [
		...(fourLegged ? [t('create.form.bodyType.fourLegged')] : []),
		...(model === 'v3' ? [] : [modelName(pickerOption('character', model)!)]),
		t('costSheet.standingOnly')
	];
	const scope = $derived(buys(modelId, !!bodyTypeOf(d).bodyType));
	const camera = $derived(CAMERAS.find(({ view }) => view === d.view) ?? CAMERAS[0]);
	/** The receipt of the request itself, so Connect, a retry and Generate again name what is bought, not the form. */
	function purchaseScope(spec: CreateSpec) {
		const camera = CAMERAS.find((option) => option.view === spec.view);
		const shown = presetOf(draftFromSpec(spec));
		return [
			...characterRecap({
				directions: spec.directions.length,
				unique: shown === 'unique',
				camera: camera ? t(camera.label) : '',
				size: spec.size,
				edited: !shown
			}).values.map((value) => value.text),
			...buys(spec.model ?? 'v3', !!spec.bodyType)
		]
			.filter(Boolean)
			.join(' · ');
	}
	const recap = $derived(
		characterRecap({
			directions: d.selected.length,
			unique: preset === 'unique',
			camera: t(camera.label),
			size: bodyError ? undefined : d.body,
			edited: !preset
		})
	);
	const traits = $derived(
		formatList([
			...(d.bodyType ? [t('create.form.bodyType.fourLegged')] : []),
			...TRAIT_KEYS.filter((key) => d[key] !== UNSET).map((key) => optionText(d[key])),
			...(isNudeBase(d) ? [t('create.form.nothingWorn')] : [])
		])
	);
	const advancedValue = $derived(
		formatList(
			[
				choiceLabel('character', d.model ?? 'v3'),
				d.auto
					? t('creation.autoFrame')
					: t('characterFacts.frame', { measure: `${formatNumber(frame ?? 0)} px` }),
				d.seed ? t('generationDetails.seed', { seed: d.seed }) : t('creation.randomSeed'),
				model.styleHints && d.outline
					? t('create.form.outlineNote', {
							outline: styleText(
								OUTLINE_TEXT,
								d.outline,
								OUTLINES.find((o) => o.value === d.outline)?.label ?? d.outline
							)
						})
					: '',
				model.styleHints && d.detail
					? t('create.form.detailNote', {
							detail: styleText(
								DETAIL_TEXT,
								d.detail,
								DETAILS.find((o) => o.value === d.detail)?.label ?? d.detail
							)
						})
					: ''
			].filter(Boolean)
		)
	);
	const sections = $derived<CreationSection[]>([
		{ id: 'describe', label: t('creation.appearance') },
		{
			id: 'game',
			label: t('creation.gameView'),
			changed:
				presetOf(d) !== presetOf(defaults) ||
				d.view !== defaults.view ||
				d.body !== defaults.body ||
				(d.sideFacingAngle ?? 0) !== 0
		},
		{
			id: 'body',
			label: t('creation.body'),
			value: traits,
			changed:
				d.bodyType !== defaults.bodyType ||
				!!isNudeBase(d) !== !!isNudeBase(defaults) ||
				TRAIT_KEYS.some((key) => d[key] !== defaults[key])
		},
		{
			id: 'advanced',
			label: t('common.advanced'),
			value: advancedValue,
			changed:
				(d.model ?? 'v3') !== (defaults.model ?? 'v3') ||
				d.auto !== defaults.auto ||
				!!d.seed ||
				!!d.outline ||
				!!d.detail,
			disclosure: { open: advancedOpen, ontoggle: (open) => (advancedOpen = open) }
		}
	]);

	// Typing in the description on a short panel (a phone keyboard open, a small window) leaves only the field and the
	// action, so the field and its caret stay in view; nothing unmounts, so the caret and any IME composition stay put.
	let describing = $state(false);
	const focusing = $derived(compact && describing && !creating);

	// After paying: the result, its quality notes, and a stopped attempt's paid review.
	let characterActions = $state<CharacterActions>();
	const running = $derived(!!creating && !creating.projectId && !creating.error);
	const stepIx = $derived(CREATE_STEPS.findIndex((s) => s.id === creating?.progress?.step));
	let result = $state.raw<Project | null>(null);
	let failedNotes = $state<string[]>([]);
	let qaWarnings = $state<string[]>([]);
	const qualityNotes = $derived([...new Set([...failedNotes, ...qaWarnings])]);
	$effect(() => {
		const id = creating?.projectId;
		let active = true;
		result = null;
		failedNotes = [];
		qaWarnings = [];
		if (id)
			void loadProject(id).then(({ rec, project }) => {
				if (!active) return;
				result = project;
				const qa = rec.rigQa as { warnings?: string[]; clips?: Record<string, ClipQa> } | undefined;
				qaWarnings = qa?.warnings ?? [];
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
			withKey(go, createMinimumTier(spec), {
				...generationPurchase(spec.name, option.gens),
				scope: purchaseScope(spec),
				includesReference: !!spec.reference
			});
		else go();
	}
	function generateAgain() {
		if (!creating) return;
		const id = creating.id;
		// A new seed: the same one re-reads the cached (bad) results.
		const spec = createRetrySpec($state.snapshot(creating.spec));
		withKey(
			() => {
				if (
					!closed &&
					createPresentation.id === id &&
					creates.some((attempt) => attempt.id === id && attempt.error && !attempt.running)
				)
					void startCreate(spec, true, id);
			},
			createMinimumTier(spec),
			{
				name: spec.name,
				estimate: cost,
				scope: purchaseScope(spec),
				includesReference: !!spec.reference
			}
		);
	}
	let tickFrame = $state(0);
	$effect(() => {
		if (!creating?.projectId) return;
		const timer = setInterval(() => tickFrame++, 110);
		return () => clearInterval(timer);
	});
	const k = $derived(Math.max(1, Math.floor(devicePixelRatio * (compact ? 1.25 : 2))));
	async function openResult() {
		const id = creating?.projectId;
		if (!id) return;
		const canOpen = () => !closed && creating?.projectId === id;
		await openProject(id, { canOpen });
		if (canOpen() && doc.id === id) customize();
	}
	const costId = `${formId}-cost`;

	/** A preset's facings on a small floor ring: filled drawn, hollow mirrored. */
	function presetMarks(
		selected: readonly DirectionName[],
		mirrors: Partial<Record<DirectionName, DirectionName>>
	) {
		const ANGLE: Record<DirectionName, number> = {
			east: 0,
			'south-east': 45,
			south: 90,
			'south-west': 135,
			west: 180,
			'north-west': 225,
			north: 270,
			'north-east': 315
		};
		return selected.map((dir) => {
			const a = (ANGLE[dir] * Math.PI) / 180;
			return {
				dir,
				x: 32 + 24 * Math.cos(a),
				y: 22 + 13 * Math.sin(a),
				kind: mirrors[dir] ? 'mirrored' : 'drawn'
			};
		});
	}
</script>

{#if creating}
	<CreationPanel sections={[]} {section} gate={progress} footer={progressFoot} />
{:else}
	<CreationPanel
		bind:this={panel}
		oninspect={() => void showChoice('directions')}
		importShortcut={() => ({
			label: t('import.importCharacter'),
			disabled: enhancing || referenceBusy,
			// Drawn from what this form shows, never another tab's saved draft.
			draw: () => drawNewCharacter($state.snapshot(d))
		})}
		{sections}
		{section}
		footer={receipt}
		{compact}
		focus={focusing ? 'describe' : undefined}
	/>
{/if}

{#snippet section(sectionId: string)}
	{#if sectionId === 'describe'}
		<div
			class="field"
			onfocusin={() => (describing = true)}
			onfocusout={(event) => {
				if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null))
					describing = false;
			}}
		>
			<label class="bu-sr" for="{formId}-details">{t('create.form.describeCharacter')}</label>
			<PromptField
				bind:this={detailsField}
				bind:busy={enhancing}
				id="{formId}-details"
				class="details-input"
				copyLabel={t('create.form.copyDetails')}
				value={d.details}
				onvalue={details}
				save={() => d.prompt}
				restore={(saved) => {
					edited();
					readPrompt(d, saved);
				}}
				spec={detailsSpec}
				accept={(enhanced, shorten) => enhancedDetails(d, enhanced, shorten)}
				activity={{ scope: `${enhanceScope}:details`, label: 'Enhance character prompt' }}
				maxOutput={2000}
				enhanceDisabled={enhanceBlocked}
				onconnect={() => connectEnhance('details')}
				onmessage={(next) => (note = next)}
				maxlength={2000}
				rows={2}
				onkeydown={(event) => {
					if (!isSubmitShortcut(event)) return;
					event.preventDefault();
					if (blocker) void showBlocker();
					else press();
				}}
				keyshortcuts="Control+Enter Meta+Enter"
				describedby="{formId}-submit-hint"
				placeholder={t(
					d.bodyType ? 'create.form.detailsPlaceholderCreature' : 'create.form.detailsPlaceholder'
				)}
			/>
			<PromptSuggestions
				label={t('create.form.lookIdeas')}
				value={d.details}
				suggestions={lookIdeas}
				onpick={(idea) => details(idea.prompt)}
			/>
			<p class="faint small">{t('create.form.appearanceHelp')}</p>
		</div>
		{#if note}<p class="creator-message" role="status">{displayMessage(note)}</p>{/if}
		<p class="bu-sr" id="{formId}-submit-hint">{t('creation.characterShortcut')}</p>
		<!-- The next Tab after the prompt controls must still reach Name and Reference. -->
		<div class="describe-more">
			<CreationName
				label={t('import.characterName')}
				title={t('create.sheet.nameTitle')}
				bind:value={d.name}
				placeholder={suggestedName}
				maxlength={80}
			/>
			<div data-create-reference id="{formId}-reference">
				<ReferenceField
					bind:value={
						() => d.reference,
						(reference) => {
							cancelReferenceRestore();
							referenceSaveFailed = false;
							d.referenceId = undefined;
							d.reference = reference;
							// Found again: taking it out later is a choice, not a loss.
							if (reference) d.referenceMissing = undefined;
						}
					}
					bind:loading={
						() => referenceLoading || restoringReference, (loading) => (referenceLoading = loading)
					}
					sideBySide="compact"
					label={modelId === 'standard' ? t('create.form.reference.characterSprite') : undefined}
					hint={t(characterReference[modelId].hint)}
					max={{ width: referenceMax, height: referenceMax }}
					issue={displayError(characterReferenceIssue(d.reference, d.model, frame, d.body) ?? '')}
					disabled={enhancing}
				/>
				{#if referenceSaveFailed && d.reference}
					<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
						{t('create.form.reference.saveUnavailable')}
					</p>
				{/if}
				{#if imageMissing}<p class="bu-notice" data-size="compact" data-tone="warning">
						<TriangleAlert size={16} /><span>{t('create.form.reference.chooseAgain')}</span>
						<button
							class="bu-action"
							type="button"
							data-variant="quiet"
							disabled={enhancing || referenceLoading}
							data-trail="create.continueWithoutReference"
							onclick={(event) => {
								cancelReferenceRestore();
								d.referenceMissing = undefined;
								d.referenceId = undefined;
								// Not Create, which a held Enter would press. A tap (detail is 0 for keys) leaves the form where it is.
								referenceButton()?.focus({ preventScroll: event.detail > 0 });
							}}>{t('create.form.reference.continueWithout')}</button
						>
					</p>{/if}
			</div>
		</div>
	{:else if sectionId === 'game'}
		<div class="field">
			<Help title={t('common.directions')} text={t('create.form.directionsHelp')} />
			<div
				id="{formId}-directions"
				class="tiles preset-tiles"
				role="radiogroup"
				aria-label={t('create.form.directionPresets')}
			>
				{#each PRESETS as option (option.id)}
					{@const on = !customDirections && preset === option.id}
					<button
						class="bu-tile choice-tile direction-tile"
						type="button"
						role="radio"
						aria-checked={on}
						tabindex={on ? 0 : -1}
						data-trail="newCharacter.directions"
						onclick={() => {
							setPreset(d, option.id);
							customDirections = false;
							promoted = undefined;
						}}
						><span class="bu-tile-art" aria-hidden="true"
							><svg class="diagram" viewBox="0 0 64 40"
								><ellipse
									cx="32"
									cy="22"
									rx="24"
									ry="13"
									class="orbit"
								/>{#each presetMarks(option.selected, option.mirrors) as mark (mark.dir)}<circle
										cx={mark.x}
										cy={mark.y}
										r={mark.kind === 'drawn' ? 3.2 : 2.6}
										class={mark.kind}
									/>{/each}</svg
							></span
						><span class="bu-tile-label">{t(PRESET_TEXT[option.id])}</span></button
					>
				{/each}
				<button
					class="bu-tile choice-tile direction-tile"
					type="button"
					role="radio"
					aria-checked={customDirections}
					tabindex={customDirections ? 0 : -1}
					data-trail="newCharacter.customDirections"
					onclick={async () => {
						customDirections = true;
						await tick();
						// On a short sheet the entire compass can open below the fold.
						firstFacing()?.scrollIntoView({ block: 'nearest' });
					}}
					><span class="bu-tile-art" aria-hidden="true"><Compass size={22} /></span>
					<span class="bu-tile-label">{t('creationSettings.custom')}</span></button
				>
			</div>
			{#if customDirections}
				<div class="field" id="{formId}-facings">
					<span class="label">{t('create.form.facingDirections')}</span>
					<DirectionCompass
						label={t('create.form.facingDirections')}
						selected={d.selected}
						mirrors={d.mirrors}
						shortLabels
						ontoggle={(dir) => (promoted = toggleDirection(d, dir))}
						onmirror={(dir) => toggleMirror(d, dir)}
					/>
					<span class="bu-sr" aria-live="polite">{announcement}</span>
				</div>
			{/if}
		</div>
		{#if sideFacing}
			{@const group = `${formId}-facing-angle`}
			<div class="field">
				<Help title={t('create.form.facingAngle.label')} text={t('create.form.facingAngle.help')} />
				<div
					class="bu-segmented"
					role="radiogroup"
					id={group}
					aria-label={t('create.form.facingAngle.label')}
				>
					{#each facingAngleOptions as option (option.angle)}
						<label class="bu-segment">
							<input
								type="radio"
								name={group}
								value={option.angle}
								checked={facingAngle === option.angle}
								onchange={() => (d.sideFacingAngle = option.angle || undefined)}
							/>
							<span class="bu-segment-face facing-angle-option">
								<Check size={14} aria-hidden="true" />
								<span class="facing-angle-name">{t(option.label)}</span>
								<span class="bu-muted bu-number">
									{t('create.form.facingAngle.degrees', { angle: formatNumber(option.angle) })}
								</span>
							</span>
						</label>
					{/each}
				</div>
			</div>
		{/if}
		<div class="field">
			<Help title={t('generationDetails.settings.camera')} text={t('create.form.cameraHelp')} />
			<div
				id="{formId}-camera"
				class="tiles"
				role="radiogroup"
				aria-label={t('generationDetails.settings.camera')}
			>
				{#each CAMERAS as option (option.view)}
					{@const on = d.view === option.view}
					{@const a = (option.angle * Math.PI) / 180}
					<button
						class="bu-tile choice-tile"
						type="button"
						role="radio"
						aria-checked={on}
						tabindex={on ? 0 : -1}
						data-trail="newCharacter.camera"
						onclick={() => (d.view = option.view)}
						><span class="bu-tile-art" aria-hidden="true"
							><svg class="diagram" viewBox="0 0 64 40"
								><line x1="4" y1="38" x2="60" y2="38" class="orbit" /><circle
									cx="32"
									cy="17"
									r="4"
									class="figure"
								/><rect x="28" y="22" width="8" height="16" rx="2" class="figure" /><line
									x1={32 - 25 * Math.cos(a)}
									y1={28 - 24 * Math.sin(a)}
									x2="32"
									y2="28"
									class="sight"
								/><circle
									cx={32 - 25 * Math.cos(a)}
									cy={28 - 24 * Math.sin(a)}
									r="3.4"
									class="mirrored"
								/></svg
							></span
						><span class="bu-tile-label">{t(option.label)}</span></button
					>
				{/each}
			</div>
		</div>
		<div class="field">
			<Help
				title={t('create.form.bodySize')}
				text={t('create.form.bodySizeHelp', {
					min: model.body.min,
					max: model.body.max,
					step: BODY_STEP
				})}
			/>
			<div
				id="{formId}-sizes"
				class="tiles preset-tiles size-tiles"
				role="radiogroup"
				aria-label={t('create.form.bodyPresets')}
			>
				{#each BODY_SIZES as size (size)}
					{@const on = sizePreset === size}
					{@const off = !validBodySize(size, d.model)}
					<button
						class="bu-tile choice-tile"
						type="button"
						role="radio"
						aria-checked={on}
						aria-disabled={off || undefined}
						tabindex={on ? 0 : -1}
						data-trail="newCharacter.size"
						onclick={() => {
							if (off) return;
							d.body = size;
							d.bodyPreset = size;
						}}
						><span class="bu-tile-label">{size}</span><span class="bu-tile-note" aria-hidden="true"
							>px</span
						></button
					>
				{/each}
				<button
					class="bu-tile choice-tile"
					type="button"
					role="radio"
					aria-checked={sizePreset === null}
					tabindex={sizePreset === null ? 0 : -1}
					data-trail="newCharacter.customSize"
					onclick={async (event) => {
						d.bodyPreset = null;
						// Arrow navigation clicks the radio, then Tab moves into the field.
						if (!event.detail) return;
						await tick();
						bodyInput?.focus();
						bodyInput?.select();
					}}><span class="bu-tile-label">{t('creationSettings.custom')}</span></button
				>
			</div>
			{#if sizePreset === null}
				<div class="pixel-input">
					<input
						bind:this={bodyInput}
						class="bu-input input"
						aria-label={t('create.form.bodySize')}
						type="number"
						inputmode="numeric"
						min={model.body.min}
						max={model.body.max}
						step={BODY_STEP}
						required
						aria-invalid={!!bodyError}
						aria-describedby={bodyError ? `${formId}-body-error` : undefined}
						bind:value={d.body}
						oninput={() => (d.bodyPreset = null)}
					/><span aria-hidden="true">px</span>
				</div>
				{#if bodyError}<p class="field-error" id="{formId}-body-error">{bodyError}</p>{/if}
			{/if}
		</div>
		<p class="bu-notice" data-size="compact" data-tone="neutral">
			<Info size={16} /><span>{t('creation.lockNotice')}</span>
		</p>
	{:else if sectionId === 'body'}
		<!-- The section's own heading names this choice, so only its help stays beside it. -->
		<div class="body-type">
			<SegmentedControl
				label={t('create.form.bodyType.label')}
				options={[
					{ value: 'humanoid', label: t('create.form.bodyType.humanoid') },
					{ value: 'four-legged', label: t('create.form.bodyType.fourLegged') }
				]}
				value={d.bodyType ?? 'humanoid'}
				onchange={(selection) => {
					edited();
					detailsField?.clearUndo();
					d.humanoidChoices = writeBodyType(d, selection as BodyType, d.humanoidChoices);
				}}
			/>
			<Help
				iconOnly
				title={t('create.form.bodyType.label')}
				text={t('create.form.bodyType.help')}
			/>
		</div>
		{#if !d.bodyType}
			<div class="field">
				<Help title={t('create.form.baseClothing')} text={t('create.form.baseClothingHelp')} />
				<SegmentedControl
					label={t('create.form.baseClothing')}
					options={[
						{ value: 'underwear', label: t('create.form.underwear') },
						{ value: 'none', label: t('create.form.nothingWorn') }
					]}
					value={isNudeBase(d) ? 'none' : baseClothesIn(d.prompt) ? 'underwear' : ''}
					onchange={(selection) => {
						edited();
						detailsField?.clearUndo();
						writeNudeBase(d, selection === 'none');
					}}
				/>
			</div>
		{/if}
		{#each TRAIT_KEYS.filter((key) => !d.bodyType || !HUMANOID_TRAITS.includes(key)) as key (key)}
			<div class="field">
				<Help title={t(TRAIT_TEXT[key].label)} text={t(TRAIT_TEXT[key].help)} />
				<div class="chips" role="radiogroup" aria-label={t(TRAIT_TEXT[key].label)}>
					{#each [UNSET, ...TRAITS[key].options] as option (option)}
						{@const on = d[key] === option}
						<button
							class="bu-action chip"
							data-variant="outline"
							type="button"
							role="radio"
							aria-checked={on}
							tabindex={on ? 0 : -1}
							data-trail="newCharacter.trait"
							onclick={() => trait(key, option)}
							>{option === UNSET ? t('create.form.notSet') : optionText(option)}</button
						>
					{/each}
				</div>
			</div>
		{/each}
	{:else}
		<div class="field">
			<Help title={t('modelPicker.title')} text={t('create.form.modelHelp')} />
			<ModelPicker
				picker="character"
				value={d.model ?? 'v3'}
				prices={characterPrices(d)}
				cautions={unfitModels}
				alike
				placement="top-start"
				onpick={(id) => (d.model = id)}
			/>
			<!-- An unknown saved model has no limits of its own to state; V3's would misdescribe it. -->
			{#if modelId === (d.model ?? 'v3')}<p class="faint small">
					{t('create.form.modelBodySize', { min: model.body.min, max: model.body.max })}
				</p>{/if}
			<p class="faint small">
				{t('create.sheet.costTitle')}
				{t('creation.characterTime', { minutes: formatNumber(est.minutes) })}
			</p>
		</div>
		{#if model.styleHints}
			<label class="field"
				><span class="label">{t('generationDetails.settings.outline')}</span><select
					class="bu-input input"
					aria-label={t('generationDetails.settings.outline')}
					title={t('create.form.outlineHelp')}
					value={d.outline ?? ''}
					onchange={(e) => (d.outline = e.currentTarget.value || undefined)}
					>{#each OUTLINES as o (o.value)}<option value={o.value}
							>{o.value
								? styleText(OUTLINE_TEXT, o.value, o.label)
								: t('create.form.outlines.default')}</option
						>{/each}</select
				></label
			>
			<label class="field"
				><span class="label">{t('generationDetails.settings.detail')}</span><select
					class="bu-input input"
					aria-label={t('generationDetails.settings.detail')}
					title={t('create.form.detailHelp')}
					value={d.detail ?? ''}
					onchange={(e) => (d.detail = e.currentTarget.value || undefined)}
					>{#each DETAILS as o (o.value)}<option value={o.value}
							>{o.value
								? styleText(DETAIL_TEXT, o.value, o.label)
								: t('create.form.details.default')}</option
						>{/each}</select
				></label
			>
		{/if}
		<div class="field">
			<Help title={t('generationDetails.settings.frame')} text={t('create.form.frameHelp')} />
			<div class="frame-controls">
				<button
					class="bu-action btn"
					data-variant="outline"
					type="button"
					aria-pressed={d.auto}
					onclick={() => {
						d.frame = frame;
						d.auto = !d.auto;
						if (!d.auto) {
							frameInput?.focus();
							frameInput?.select();
						}
					}}>{t('create.form.auto')}</button
				>
				<div class="pixel-input">
					<input
						bind:this={frameInput}
						id="{formId}-frame"
						class="bu-input input"
						aria-label={t('create.form.frameSize')}
						type="number"
						min={autoFrame(d.body || 32)}
						max="256"
						step="1"
						value={frame ?? ''}
						oninput={(e) => {
							d.auto = false;
							d.frame = e.currentTarget.value === '' ? undefined : e.currentTarget.valueAsNumber;
						}}
					/><span aria-hidden="true">px</span>
				</div>
			</div>
			{#if (frame ?? 0) > 80}<p class="creator-message">
					{(frame ?? 0) > 128 ? t('create.form.frameAbove128') : t('create.form.frameAbove80')}
				</p>{/if}
		</div>
		<div class="field">
			<Help title={t('generationDetails.settings.seed')} text={t('create.form.seedHelp')} />
			<input
				id="{formId}-seed"
				class="bu-input input"
				aria-label={t('generationDetails.settings.seed')}
				inputmode="numeric"
				pattern="[0-9]*"
				bind:value={d.seed}
				placeholder={t('create.form.random')}
			/>
		</div>
		<div class="field">
			<div class="field-head">
				<label class="label" for="{formId}-prompt">{t('create.form.exactPrompt')}</label>
				<Help
					iconOnly
					title={t('create.form.promptHelpTitle')}
					text={t('create.form.promptHelp')}
				/>
			</div>
			<PromptField
				bind:this={promptField}
				bind:busy={enhancing}
				id="{formId}-prompt"
				class="exact-input"
				copyLabel={t('create.form.copyPrompt')}
				value={d.prompt}
				onvalue={(text) => {
					edited();
					readPrompt(d, text);
				}}
				spec={promptSpec}
				activity={{ scope: `${enhanceScope}:prompt`, label: 'Enhance character prompt' }}
				maxOutput={2000}
				enhanceDisabled={enhanceBlocked}
				onconnect={() => connectEnhance('prompt')}
				onmessage={(next) => (note = next)}
				maxlength={2000}
				spellcheck={false}
			/>
			{#if !d.bodyType && d.prompt.trim() && !baseClothesIn(d.prompt)}<p class="faint small">
					{t('create.form.noBaseClothing')}
				</p>{/if}
		</div>
		<ApiPeek
			targets={[
				{
					scope: 'character-create',
					label: t('create.sheet.create'),
					plan: createPlan(formSpec, !d.seed)
				},
				...(['details', 'prompt'] as const).map((target) => ({
					scope: `character-${target}-enhance`,
					label: t(
						target === 'details' ? 'create.form.enhanceDetails' : 'create.form.enhancePrompt'
					),
					activityScope: `${enhanceScope}:${target}`,
					plan: [
						{
							...routes.enhanceCharacterV3Prompt(characterEnhanceInput(d)),
							label:
								target === 'details'
									? 'Enhance character details'
									: 'Enhance exact character prompt',
							generations: 0.05
						}
					]
				}))
			]}
		/>
	{/if}
{/snippet}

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

{#snippet receipt()}
	<PaidAction
		lead={recap.lead}
		recap={recap.values.map(({ text, target }) => ({
			text,
			onclick: () => void showChoice(target)
		}))}
		note={receiptNote}
		{alerts}
		blocker={blocker?.text}
		label={accepted.length ? t('create.sheet.createAnyway') : t('create.sheet.create')}
		estimate={bodyError || !d.selected.length ? undefined : `~${gensRange}`}
		estimateLabel={t('create.sheet.estimated', { gens: gensRange })}
		{scope}
		busy={enhancing || referenceBusy}
		{compact}
		onpress={press}
		onblocked={() => void showBlocker()}
	/>
{/snippet}

{#snippet alerts()}
	<TierNotice
		id="{formId}-tier"
		{minimumTier}
		recommendedTier={GENERATION_RECOMMENDATION.tier}
		feature={t('create.sheet.feature')}
		recommendation={GENERATION_RECOMMENDATION.reason}
	/>
{/snippet}

{#snippet receiptNote()}
	{#each warnings as warning, index (index)}<span>{displayError(warning)}</span>{/each}
	{#if showUsdFunding()}<span>{t('tierNotice.usdFunding')}</span>{/if}
{/snippet}

{#snippet progress()}
	{#if creating}
		{@const name = result?.manifest.name ?? creating.spec.name}
		<h2 class="progress-title">
			{creating.projectId ? t('create.sheet.ready', { name }) : t('creation.drawing', { name })}
		</h2>
		{#if creating.projectId}
			{#if result}
				<CharacterActions id={creating.projectId} {name} bind:this={characterActions} />
				{@const a =
					result.manifest.rig.animations.find((x) => x.id === 'walk') ??
					result.manifest.rig.animations[0]}
				<div class="review-grid">
					{#each result.manifest.rig.directions as dir (dir.id)}
						<figure tabindex="-1" {@attach contextMenu((source) => characterActions?.show(source))}>
							<Sprite
								img={composeCell(
									result,
									{},
									a.id,
									dir.id,
									a.frames[tickFrame % a.frames.length].cell
								)}
								w={result.manifest.rig.cell.w}
								h={result.manifest.rig.cell.h}
								{k}
								limit={96}
								checker
								label={t('create.sheet.resultFrame', {
									name,
									move: getLocale() === 'en' ? a.id : displayMove(a.id),
									direction: displayDirectionInSentence(dir.id)
								})}
							/>{displayDirection(dir.id)}
						</figure>
					{/each}
				</div>
			{/if}
			{#if qualityNotes.length}
				<details class="quality-notes small" open={failedNotes.length > 0}>
					<summary>{t('create.sheet.qualityNotes', { count: qualityNotes.length })}</summary>
					<ul class="reasons">
						{#each qualityNotes as w (w)}<li>
								<TriangleAlert size={12} />{plain(w, t, displayDirection, displayMove)}
							</li>{/each}
					</ul>
				</details>
			{/if}
		{:else}
			{#if !creating.error}<ol class="steps-list">
					{#each CREATE_STEPS as s, i (s.id)}
						<li class:done={i < stepIx} class:now={i === stepIx}>
							{#if i < stepIx}<Check size={16} />{:else if i === stepIx}<Ring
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
								limit={96}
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
		{/if}
		<ApiPeek
			targets={creating.projectId
				? [
						{
							scope: 'character-create-result',
							label: t('create.sheet.resultLabel'),
							plan: creating.spec ? createPlan(creating.spec) : [],
							activityScope: creating.spec?.activityScope
						}
					]
				: [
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
					]}
		/>
	{/if}
{/snippet}

{#snippet progressFoot()}
	{#if creating}
		<div class="progress-foot">
			{#if creating.projectId}
				<p class="foot-note">{t('create.sheet.saved')}</p>
				<button
					class="bu-btn foot-action"
					data-variant="primary"
					type="button"
					data-trail="create.openCharacter"
					onclick={openResult}>{t('create.sheet.openCharacter')}</button
				>
			{:else if creating.error}
				<div class="recovery">
					<button
						class="bu-action"
						data-variant="quiet"
						type="button"
						disabled={creating.running}
						data-trail="create.discard"
						onclick={async () => {
							// Discarding the attempt shown here leaves with it; Edit setup keeps the screen for the form. The leave
							// belongs to this screen and attempt: not to a creator opened, or an attempt shown, while it saved.
							if (!creating) return;
							discardingAttempt = true;
							const discarded = await discardCreate(creating.id);
							if (discarded && !closed && !createPresentation.id && creatingCharacter())
								leaveCreation();
							discardingAttempt = false;
						}}>{t('common.discard')}</button
					>
					<button
						class="bu-action"
						data-variant="outline"
						type="button"
						disabled={creating.running}
						data-trail="create.editSetup"
						onclick={() => void editSetup()}>{t('create.sheet.editSetup')}</button
					>
				</div>
				<button
					class="bu-btn foot-action"
					data-variant="primary"
					type="button"
					disabled={creating.running}
					data-trail="create.generateAgain"
					aria-describedby={showUsdFunding() ? `${costId} ${costId}-funding` : costId}
					onclick={generateAgain}
					>{t('common.generateAgain')}<span class="cost" aria-hidden="true">
						· ~{gensRange}</span
					></button
				>
				<span id={costId} class="bu-sr">{t('create.sheet.estimated', { gens: gensRange })}</span>
				{#if showUsdFunding()}<p class="foot-note" id="{costId}-funding">
						{t('tierNotice.usdFunding')}
					</p>{/if}
			{:else if running}
				<p class="foot-note">
					{t('create.sheet.estimated', { gens: gensRange })} · {t('common.keepsRunning')}
				</p>
			{/if}
		</div>
	{/if}
{/snippet}

<style>
	.body-type {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.body-type > :global(.bu-segmented) {
		flex: 1;
		min-width: 0;
	}
	.field {
		display: grid;
		gap: 6px;
		min-width: 0;
	}
	.field-head {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.field p,
	.creator-message,
	.progress-foot p {
		margin: 0;
	}
	.describe-more {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
	}
	.input {
		min-width: 0;
	}
	/* Tiles at least 80 px wide, as many as fit. */
	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(88px, 1fr));
		gap: 8px;
		padding: 4px;
		margin: -4px;
	}
	.preset-tiles {
		grid-template-columns: repeat(3, minmax(0, 1fr));
	}
	@container (min-width: 520px) {
		.preset-tiles {
			grid-template-columns: repeat(6, minmax(0, 1fr));
		}
	}
	.direction-tile .diagram {
		max-width: 100%;
		height: 28px;
	}
	.direction-tile .bu-tile-art {
		min-height: 28px;
		min-width: 0;
		width: 100%;
	}
	.choice-tile {
		min-height: 80px;
	}
	.direction-tile {
		min-height: 56px;
		padding: 4px 2px;
		gap: 2px;
	}
	.size-tiles .choice-tile {
		min-height: 52px;
		justify-content: center;
	}
	.choice-tile .bu-tile-label {
		white-space: normal;
		overflow-wrap: anywhere;
	}
	.diagram {
		width: 64px;
		height: 40px;
		overflow: visible;
	}
	.diagram .orbit {
		fill: none;
		stroke: currentColor;
		stroke-opacity: 0.3;
	}
	.diagram .drawn,
	.diagram .figure {
		fill: currentColor;
	}
	.diagram .figure {
		opacity: 0.55;
	}
	.diagram .mirrored {
		fill: none;
		stroke: currentColor;
		stroke-width: 1.4;
	}
	.diagram .sight {
		stroke: currentColor;
		stroke-dasharray: 2 2;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.chip {
		min-width: 44px;
		min-height: 44px;
		padding-inline: 12px;
	}
	.frame-controls {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 5px;
	}
	.frame-controls .btn {
		min-height: 44px;
		padding-inline: 0;
	}
	.frame-controls .pixel-input {
		grid-column: span 3;
	}
	.pixel-input {
		position: relative;
		min-width: 0;
	}
	.pixel-input input {
		min-height: 44px;
		padding-right: 33px;
		font-variant-numeric: tabular-nums;
		appearance: textfield;
		-moz-appearance: textfield;
	}
	.pixel-input input::-webkit-inner-spin-button {
		-webkit-appearance: none;
	}
	.pixel-input > span {
		position: absolute;
		right: 10px;
		top: 50%;
		transform: translateY(-50%);
		color: var(--bu-muted);
		font-size: 14px;
		pointer-events: none;
	}
	.facing-angle-option {
		display: grid;
		grid-template-columns: minmax(14px, 1fr) auto minmax(14px, 1fr);
		align-content: center;
		row-gap: 2px;
	}
	.facing-angle-name {
		grid-column: 1 / -1;
		grid-row: 1;
	}
	.facing-angle-option :global(svg) {
		justify-self: end;
	}
	.creator-message,
	.foot-note {
		color: var(--bu-muted);
		font-size: 14px;
		line-height: 1.5;
		overflow-wrap: anywhere;
	}
	.field-error {
		margin: 0;
		color: var(--bu-danger);
		font-size: 14px;
		line-height: 1.5;
	}
	:global(.creation-rail .details-input) {
		min-height: 82px;
		max-height: 160px;
		resize: vertical;
	}
	:global(.creation-rail .exact-input) {
		min-height: 160px;
		resize: vertical;
		line-height: 1.6;
	}
	.progress-title {
		margin: 0;
		font-size: 17px;
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.review-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
		gap: 8px;
	}
	.review-grid figure {
		display: grid;
		justify-items: center;
		gap: 4px;
		margin: 0;
		font-size: 14px;
	}
	.quality-notes {
		color: var(--bu-muted);
	}
	.quality-notes summary {
		cursor: pointer;
		padding-block: 8px;
	}
	.reasons {
		padding-top: 4px;
	}
	.progress-foot {
		display: grid;
		flex: none;
		gap: 6px;
		padding: 8px 6px var(--panel-bottom) 5px;
	}
	.recovery {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 6px;
	}
	.recovery > button,
	.foot-action {
		min-height: 44px;
	}
	.foot-action {
		width: 100%;
		white-space: normal;
	}
</style>
