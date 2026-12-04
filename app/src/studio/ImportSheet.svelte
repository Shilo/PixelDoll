<script lang="ts">
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { openerLabel } from './openerLabel.ts';
	import { onDestroy, tick, untrack } from 'svelte';
	import Sheet from './Sheet.svelte';
	import { fileDrop, preventFileNavigation } from './fileDrop.ts';
	import DirectionCompass from './DirectionCompass.svelte';
	import DirectionPresets from './DirectionPresets.svelte';
	import { facingOf, PRESETS, presetOf, type DirectionPreset } from './characterConfig.ts';
	import { default as ApiPeek } from './ApiPeek.svelte';
	import ApiPreview from './ApiPreview.svelte';
	import { libraryPlan, characterZipPlan, equipmentZipPlan } from './apiPlans.ts';
	import Sprite from './Sprite.svelte';
	import { app, getKeyRevision } from '../lib/app.svelte.ts';
	import { composeCell } from '../lib/compose/compose.ts';
	import {
		availableDirectionViews,
		configureImportedDirections,
		directionArtwork,
		importDirectionChoice,
		editDirectionChoice
	} from '../lib/rig/directions.ts';
	import { displayDirection } from './displayDirection.ts';
	import {
		displayDirectionList,
		displayDirectionProblem,
		formatList
	} from './displayDirectionProblem.ts';
	import { displayMove } from './displayMove.ts';
	import { flipH } from '../lib/rig/mirror.ts';
	import type { DirectionName, RigDirection } from '../lib/rig/rig.ts';
	import {
		characterId,
		downloadCharacter,
		downloadEquipment,
		listCharacters,
		type LibraryCharacter
	} from '../lib/pixellab/library.ts';
	import {
		CharacterImportError,
		readCharacterZip,
		saveImportedCharacter,
		type CharacterImportState,
		type ImportedCharacter
	} from '../lib/store/import.ts';
	import { MAX_ZIP_BYTES } from '../lib/store/zip.ts';
	import { clipKind } from '../lib/runtime/timeline.js';
	import { workspaceCopy } from '../lib/store/workspace-mode.ts';
	import { firstUnifiedBodyFrame, launchUnifiedEditor } from './unifiedEditorLaunch.svelte.ts';
	import {
		ui,
		doc,
		store,
		openAppearance,
		refreshProjects,
		openProject,
		toast,
		withKey
	} from './state.svelte.ts';
	import { customize } from './experience/state.svelte.ts';
	import {
		ChevronLeft,
		ChevronRight,
		Download,
		FileArchive,
		Info,
		KeyRound,
		TriangleAlert
	} from './icons.ts';
	import { t } from 'svelte-whisper';
	import ReportButton from './ReportButton.svelte';
	import RichMessage from './RichMessage.svelte';
	import { displayMessage, errorMessage } from '../lib/i18n.ts';
	import { errorTranslation, LocalizedError, message, type Message } from '../lib/message.ts';

	let { source }: { source: 'device' | 'pixellab' } = $props();
	let prepared = $state.raw<ImportedCharacter | null>(null);
	let previewValid = $state(false),
		nameInitialized = false;
	let directionChoices = $state.raw<RigDirection[] | null>(null);
	let facing = $state<DirectionName>('south');
	const originalDirections = $derived(prepared?.project.manifest.rig.directions ?? []);
	const originalIds = $derived(originalDirections.map(({ id }) => id));
	const availableDirections = $derived(availableDirectionViews(originalDirections));
	const directions = $derived(directionChoices ?? originalDirections);
	const mirrors = $derived(
		Object.fromEntries(directions.flatMap(({ id, mirrorOf }) => (mirrorOf ? [[id, mirrorOf]] : [])))
	);
	const selected = $derived(directions.map(({ id }) => id));
	const replaced = $derived(
		originalDirections.flatMap(({ id, mirrorOf }) => (!mirrorOf && mirrors[id] ? [id] : []))
	);
	const activePreset = $derived(presetOf({ selected, mirrors }));
	const availablePresets = $derived(
		prepared
			? PRESETS.filter(
					(preset) =>
						facingOf(preset).every(({ id, mirrorOf }) => originalIds.includes(mirrorOf ?? id)) &&
						!importDirectionChoice(prepared!.project, facingOf(preset)).problem
				)
			: []
	);
	const directionChoice = $derived(
		prepared && directionChoices ? importDirectionChoice(prepared.project, directions) : undefined
	);
	const directionError = $derived(directionChoice?.problem);
	const leftOutMoves = $derived(
		directionChoice?.leftOut.length && prepared
			? formatList(
					directionChoice.leftOut.map((id) =>
						displayMove(id, prepared!.project.manifest.rig.animations)
					)
				)
			: ''
	);
	const previewFacing = $derived(directions.find(({ id }) => id === facing) ?? directions[0]);
	let states = $state.raw<CharacterImportState[]>([]),
		stateId = $state(''),
		moveStates = $state.raw<string[]>([]),
		excludedPoses = $state.raw<string[]>([]);
	let bytes: Uint8Array | null = null;
	let name = $state(''),
		id = $state(''),
		error = $state<Message | string>(''),
		busy = $state(false),
		saving = $state(false),
		loading = $state(false);
	let characters = $state.raw<LibraryCharacter[]>([]),
		total = $state(0),
		offset = $state(0),
		listed = $state(false),
		previewRevision = $state(0),
		libraryError = $state<Message | string>('');
	// The exception behind `libraryError`, for Report.
	let libraryCause = $state.raw<unknown>();
	// The error behind `error`, for Report. A wrong choice of file is the person's to fix, so it has none.
	let cause = $state.raw<unknown>();
	const FILE_CHOICE = new Set([
		'import.error.chooseZipFile',
		'import.error.oneAtATime',
		'import.error.chooseZip',
		'zip.tooLarge'
	]);
	function fail(e: unknown) {
		error = e === undefined ? '' : errorMessage(e);
		cause = FILE_CHOICE.has(errorTranslation(e)?.key ?? '') ? undefined : e;
	}
	let alive = true;
	let fileInput = $state<HTMLInputElement>();
	let dragging = $state(false);
	const drop = fileDrop(
		() => busy,
		(active) => (dragging = active),
		(files) => {
			if (!files.length)
				fail(new LocalizedError('Choose a ZIP file, not a folder.', 'import.error.chooseZipFile'));
			else void importFiles(files);
		}
	);
	// A character picked from PixelLab, kept through a change of standing State.
	let picked = $state('');
	const equipmentItems = $derived(
		prepared?.project.manifest.items.filter((item) => item.slot !== 'body').length ?? 0
	);
	// PixelLab exports a paper doll's items per State, with the account's token, so every imported State's equipment is
	// fetched and layered onto the character's ZIP. A State whose download fails comes in without its items, with a note.
	const equipmentFetches = new Map<string, Promise<Uint8Array | null>>();
	// The States PixelLab says another account owns: asked again only with another connection.
	const refused = new Set<string>();
	const notYours = (e: unknown) => errorTranslation(e)?.key === 'import.error.equipmentNotYours';
	// The connection the cached downloads were made with: another account's equipment is never reused.
	let equipmentRevision = -1;
	// Moves the person turned off, kept off when a retry or another standing State brings in more.
	const deselected = new Set<string>();
	let fetchingEquipment = $state(false),
		equipmentError = $state.raw<unknown>(),
		// What the failure left out: every item, or only some States' (named when it is one).
		equipmentLoss = $state.raw<{ state?: string; some?: boolean }>({});
	const equipmentProblem = $derived(errorTranslation(equipmentError)?.key);
	// The connection the shown equipment failure was met with.
	let errorRevision = -1;
	// Whose character it is depends on the connection: none (or a refused key) shows how to connect, another one asks
	// PixelLab again.
	$effect(() => {
		const connected = !!app.key && !app.keyRejected;
		untrack(() => {
			if (!notYours(equipmentError)) return;
			if (!connected) equipmentError = undefined;
			else if (errorRevision !== getKeyRevision()) void retryEquipment();
		});
	});
	/** One State's equipment download, logged with the character's other calls (`scope`, its standing State). */
	function equipmentFor(id: string, scope: string) {
		if (equipmentRevision !== getKeyRevision()) {
			equipmentFetches.clear();
			refused.clear();
			equipmentRevision = getKeyRevision();
		}
		let work = equipmentFetches.get(id);
		if (!work) {
			work = downloadEquipment(app.key, id, reads.signal, { activityScope: zipScope(scope) });
			equipmentFetches.set(id, work);
			// A failure is tried again on the next request instead of kept, except another account's character: that stays
			// until the connection changes.
			work.catch((e) => {
				if (equipmentFetches.get(id) !== work) return;
				if (notYours(e)) refused.add(id);
				else equipmentFetches.delete(id);
			});
		}
		return work;
	}
	const reads = new AbortController();
	const peekScope = crypto.randomUUID();
	const listScope = (page: number) => `${peekScope}:library:${page}`;
	function zipScope(value: string) {
		try {
			return `${peekScope}:zip:${characterId(value)}`;
		} catch {
			return `${peekScope}:zip:invalid`;
		}
	}
	onDestroy(() => {
		alive = false;
		reads.abort();
	});
	const preview = $derived.by(() => {
		const p = prepared?.project;
		if (!p || !previewFacing) return null;
		const m = p.manifest;
		const artwork = directionArtwork(originalDirections, previewFacing);
		const img = composeCell(
			p,
			m.presets[0]?.items ?? { body: m.rig.baseItem },
			m.rig.animations[0].id,
			artwork.id,
			0
		);
		return artwork.flip ? flipH(img) : img;
	});
	function changeDirection(id: DirectionName, control: 'direction' | 'mirror') {
		const next = editDirectionChoice(originalDirections, directions, id, control);
		setDirections(next);
		if (next.some((dir) => dir.id === id)) facing = id;
	}
	function setDirections(next: RigDirection[]) {
		directionChoices =
			originalDirections.length === next.length &&
			next.every(
				(dir, index) =>
					dir.id === originalDirections[index].id &&
					dir.mirrorOf === originalDirections[index].mirrorOf
			)
				? null
				: next;
	}
	function choosePreset(preset: DirectionPreset) {
		setDirections(facingOf(preset));
	}
	$effect(() => {
		if (source === 'pixellab' && app.key && !listed) {
			listed = true;
			void load(0);
		}
	});
	function reset() {
		picked = '';
		equipmentFetches.clear();
		refused.clear();
		deselected.clear();
		equipmentError = undefined;
		equipmentLoss = {};
		prepared = null;
		directionChoices = null;
		facing = 'south';
		previewValid = false;
		nameInitialized = false;
		bytes = null;
		fail(undefined);
		name = '';
		states = [];
		stateId = '';
		moveStates = [];
		excludedPoses = [];
		drop.reset();
	}
	function close() {
		if (!saving) {
			reads.abort();
			ui.sheet = null;
		}
	}
	async function load(next: number) {
		loading = true;
		libraryError = '';
		try {
			const page = await listCharacters(app.key, next, reads.signal, {
				activityScope: listScope(next)
			});
			if (!alive) return;
			characters = page.characters;
			total = page.total;
			offset = next;
			previewRevision++;
		} catch (e) {
			if (alive) {
				libraryError = errorMessage(e);
				libraryCause = e;
			}
		} finally {
			if (alive) loading = false;
		}
	}
	function choices(
		available: CharacterImportState[],
		selected: string | undefined,
		selection: readonly string[] | 'all' | undefined
	) {
		states = available;
		stateId = selected ?? available[0]?.id ?? '';
		moveStates = [
			...new Set(
				selection === 'all'
					? available
							.filter((s) => s.animations !== 0 && s.movesCompatible !== false)
							.map((s) => s.id)
					: (selection ?? (stateId ? [stateId] : []))
			)
		];
	}
	function stateLabel(state: CharacterImportState, all = states) {
		const label = state.name || t('import.untitledState');
		return all.filter((s) => (s.name || t('import.untitledState')) === label).length > 1
			? `${label} (${all.indexOf(state) + 1})`
			: label;
	}
	async function prepare(
		data: Uint8Array,
		selected?: string,
		selection?: readonly string[] | 'all',
		fromLibrary = !!picked
	) {
		bytes = data;
		previewValid = false;
		let equipmentFailure: unknown,
			equipped = false;
		// Other States whose download failed, and why: the standing State's failure leaves every item out instead.
		let failedStates: string[] = [],
			stateFailures = new Map<string, unknown>();
		// Equipment read while the connection changed belongs to the previous account: prepare again with the new one.
		const revision = getKeyRevision();
		const stale = () => fromLibrary && revision !== getKeyRevision();
		const standing = selected?.toLowerCase();
		// Whether the import takes a State's pose or moves (every State until the first preview tells which fit).
		const takes = (id: string, known: readonly CharacterImportState[]) => {
			const state = known.find((s) => s.id.toLowerCase() === id.toLowerCase());
			if (id.toLowerCase() === standing || !state) return true;
			const pose = state.poseCompatible !== false && !excludedPoses.includes(state.id);
			const moves =
				selection === 'all'
					? state.animations !== 0 && state.movesCompatible !== false
					: !!selection?.includes(state.id);
			return pose || moves;
		};
		// The equipment of every State this import takes, three downloads at a time, the standing State first. A failed
		// standing download leaves every item out, as before: the other States' gear joins its items.
		const equipment =
			fromLibrary && selected && app.key && !app.keyRejected
				? async (ids: readonly string[]) => {
						const queue = ids
							// What fits was measured against the last preview's standing State: another one may fit others.
							.filter((id) =>
								takes(id, prepared?.stateId?.toLowerCase() === standing ? states : [])
							)
							.sort(
								(a, b) =>
									Number(b.toLowerCase() === standing) - Number(a.toLowerCase() === standing)
							);
						const found = new Map<string, Uint8Array>(),
							failures = new Map<string, unknown>();
						fetchingEquipment = true;
						try {
							await Promise.all(
								Array.from({ length: Math.min(3, queue.length) }, async () => {
									for (let id = queue.shift(); id !== undefined; id = queue.shift())
										try {
											const zip = await equipmentFor(id, selected);
											if (zip) found.set(id, zip);
										} catch (e) {
											if (reads.signal.aborted) throw e;
											failures.set(id, e);
										}
								})
							);
						} finally {
							if (alive) fetchingEquipment = false;
						}
						const standingFailure = [...failures].find(([id]) => id.toLowerCase() === standing);
						if (standingFailure) {
							equipmentFailure = standingFailure[1];
							return new Map<string, Uint8Array>();
						}
						stateFailures = failures;
						failedStates = [...failures.keys()];
						equipped = found.size > 0;
						return found;
					}
				: undefined;
		try {
			const read = (scope: 'all' | 'standing' | 'none') =>
				readCharacterZip(
					data,
					selected,
					selection,
					{ exclude: excludedPoses },
					!equipment || scope === 'none'
						? undefined
						: scope === 'all'
							? equipment
							: async (ids) => equipment(ids.filter((id) => id.toLowerCase() === standing))
				);
			let result: ImportedCharacter,
				others = false;
			try {
				result = await read('all');
			} catch (e) {
				// Equipment that cannot be used leaves the character as it is: read it again with the standing State's alone,
				// then without any, and say why.
				if (!equipped || reads.signal.aborted) throw e;
				try {
					result = await read('standing');
					others = true;
				} catch {
					if (reads.signal.aborted) throw e;
					result = await read('none');
					failedStates = [];
				}
				equipmentFailure = e;
			}
			if (!alive) return;
			if (stale()) return prepare(data, selected, selection, fromLibrary);
			// Only a State this import takes is worth a note.
			const missed = failedStates.filter((id) => takes(id, result.states ?? []));
			const missedState = (result.states ?? []).find(
				(s) => missed.length === 1 && s.id.toLowerCase() === missed[0].toLowerCase()
			);
			if (!others && failedStates.length && !missed.length) equipmentFailure = undefined;
			// Named for the States this import takes, one that trying again may fix first.
			if (!others && missed.length) {
				const reasons = missed.map((id) => stateFailures.get(id));
				equipmentFailure = reasons.find((e) => !notYours(e)) ?? reasons[0];
			}
			// Whose character it is means nothing once the connection is gone or refused (lost while this preview ran).
			if (notYours(equipmentFailure) && (!app.key || app.keyRejected)) equipmentFailure = undefined;
			equipmentError = equipmentFailure;
			errorRevision = revision;
			equipmentLoss = others
				? { some: true }
				: missedState
					? { state: stateLabel(missedState, result.states) }
					: missed.length
						? { some: true }
						: {};
			if (fromLibrary && result.extra.character) delete result.extra.character.verifyStanding;
			if (prepared?.stateId !== result.stateId) {
				directionChoices = null;
				facing = 'south';
			}
			choices(result.states ?? [], result.stateId, selection);
			prepared = result;
			previewValid = true;
			if (!nameInitialized) {
				name = result.project.manifest.name.slice(0, 60);
				nameInitialized = true;
			}
		} catch (e) {
			if (alive && e instanceof CharacterImportError)
				choices(e.states, e.stateId ?? selected, selection);
			throw e;
		}
	}
	async function importFiles(files: readonly File[]) {
		if (busy || !files.length) return;
		reset();
		busy = true;
		try {
			if (files.length !== 1)
				throw new LocalizedError('Choose one character ZIP at a time.', 'import.error.oneAtATime');
			const file = files[0];
			if (!/\.zip$/i.test(file.name))
				throw new LocalizedError(
					'Choose a ZIP file exported from PixelLab or PixelDoll.',
					'import.error.chooseZip'
				);
			if (file.size > MAX_ZIP_BYTES)
				throw new LocalizedError('Choose a ZIP smaller than 64 MB.', 'zip.tooLarge');
			const data = new Uint8Array(await file.arrayBuffer());
			if (alive) await prepare(data, undefined, 'all');
		} catch (e) {
			if (alive) fail(e);
		} finally {
			if (alive) busy = false;
		}
	}
	function fileChanged(e: Event) {
		const input = e.currentTarget as HTMLInputElement,
			files = Array.from(input.files ?? []);
		input.value = ''; // Choosing the same file after an error or reset must fire change again.
		void importFiles(files);
	}
	async function fromPixelLab(value: string) {
		if (busy) return;
		reset();
		busy = true;
		try {
			const selected = characterId(value);
			const data = await downloadCharacter(selected, reads.signal, {
				activityScope: zipScope(selected)
			});
			if (!alive) return;
			// Set before the first preview: a selection that fixes a failed one still brings the equipment.
			picked = selected;
			await prepare(data, selected, 'all', true);
		} catch (e) {
			if (alive) fail(e);
		} finally {
			if (alive) busy = false;
		}
	}
	async function retryEquipment() {
		if (!bytes || busy || !stateId) return;
		// Every download again, a damaged one too, but not one PixelLab keeps to another account: trying again with the same
		// connection cannot change whose it is.
		for (const id of [...equipmentFetches.keys()])
			if (!refused.has(id)) equipmentFetches.delete(id);
		fail(undefined);
		busy = true;
		try {
			await prepare(bytes, stateId, withEquipmentMoves(moveStates, stateId));
		} catch (e) {
			if (alive) fail(e);
		} finally {
			if (alive) busy = false;
		}
	}
	/** The selection with the moves only equipment can bring (a State PixelLab's ZIP lists without moves, so they were
	 *  never offered), of the standing State or one whose pose fits it, unless they were turned off. */
	function withEquipmentMoves(selection: readonly string[], standing: string) {
		return [
			...selection,
			...(picked
				? states
						.filter(
							(s) =>
								s.animations === 0 &&
								(s.id === standing || s.poseCompatible) &&
								!deselected.has(s.id) &&
								!selection.includes(s.id)
						)
						.map((s) => s.id)
				: [])
		];
	}
	async function changeState(value: string) {
		if (!bytes || busy) return;
		const data = bytes;
		const selected = moveStates.filter((id) =>
			states.some((s) => s.id === id && s.animations !== 0)
		);
		stateId = value;
		fail(undefined);
		busy = true;
		try {
			await prepare(data, value, withEquipmentMoves(selected, value));
		} catch (e) {
			if (alive) fail(e);
		} finally {
			if (alive) busy = false;
		}
	}
	async function changeMoves(id: string, include: boolean) {
		if (!bytes || busy) return;
		const data = bytes;
		moveStates = include ? [...moveStates, id] : moveStates.filter((value) => value !== id);
		if (include) deselected.delete(id);
		else deselected.add(id);
		fail(undefined);
		busy = true;
		try {
			await prepare(data, stateId, moveStates);
		} catch (e) {
			if (alive) fail(e);
		} finally {
			if (alive) busy = false;
		}
	}
	async function changePose(id: string, include: boolean) {
		if (!bytes || busy) return;
		excludedPoses = include
			? excludedPoses.filter((value) => value !== id)
			: [...excludedPoses, id];
		fail(undefined);
		busy = true;
		try {
			await prepare(bytes, stateId, moveStates);
		} catch (e) {
			if (alive) fail(e);
		} finally {
			if (alive) busy = false;
		}
	}
	const canImportAndEdit = $derived(
		!workspaceCopy &&
			prepared &&
			!!firstUnifiedBodyFrame(prepared.project, directions, previewFacing?.id)
	);

	async function save(edit = false) {
		if (!prepared || !previewValid || busy || directionError) return;
		const preferred = previewFacing?.id;
		busy = true;
		saving = true;
		fail(undefined);
		try {
			let imported = prepared;
			if (directionChoices) {
				const { metadata, ...project } = await configureImportedDirections(
					prepared.project,
					directionChoices,
					prepared.extra
				);
				imported = { ...prepared, project, extra: { ...prepared.extra, ...metadata } };
			}
			const projectId = await saveImportedCharacter(imported, name);
			await refreshProjects();
			if (!alive) return;
			await openProject(projectId);
			if (!alive) return;
			customize();
			ui.sheet = null;
			const alias = store.projects.find((entry) => entry.id === projectId)?.exportId;
			if (
				alias &&
				store.projects.some((entry) => entry.id !== projectId && entry.exportId === alias)
			)
				toast(message('renameSheet.characterIdConflict'), { tone: 'warning', report: false });
			else
				toast(
					message('import.imported', { name: name.trim() }),
					!ui.sheet
						? {
								duration: 8000,
								actionLabel: message('appearance.action'),
								action: () => {
									if (doc.id === projectId) openAppearance(projectId);
								}
							}
						: undefined
				);
			if (edit) {
				await tick();
				const project = doc.id === projectId ? store.project : null;
				const target =
					project && firstUnifiedBodyFrame(project, project.manifest.rig.directions, preferred);
				if (target) launchUnifiedEditor({ ...target, projectId, tool: 'pencil' });
				else toast(message('frameEditor.unified.unavailable'), { tone: 'warning' });
			}
		} catch (e) {
			if (alive) fail(e);
		} finally {
			if (alive) {
				busy = false;
				saving = false;
			}
		}
	}
</script>

<svelte:window ondragover={preventFileNavigation} ondrop={preventFileNavigation} />

<Sheet
	title={source === 'device' ? t('import.titleFile') : t('import.titlePixelLab')}
	onclose={close}
	locked={saving}
	back={prepared && !busy ? reset : undefined}
	backDiscards
	dirty={!!prepared}
	className={prepared
		? 'import-sheet import-review'
		: source === 'pixellab' && app.key && !app.keyRejected
			? 'import-sheet import-browse'
			: 'import-sheet'}
>
	{#snippet developer()}
		{#if source === 'pixellab'}<ApiPeek
				targets={[
					{
						scope: 'library-open',
						label: t('import.browseLibrary'),
						plan: libraryPlan(),
						activityScope: listScope(0)
					},
					...(app.key && !app.keyRejected
						? [
								{
									scope: 'library-refresh',
									label: t('import.refreshLibrary'),
									plan: libraryPlan(offset),
									activityScope: listScope(offset)
								},
								...characters.map((ch) => ({
									scope: `library-character-${ch.id}`,
									label: t('import.previewNamed', { name: ch.name || t('import.character') }),
									plan: [...characterZipPlan(ch.id), ...equipmentZipPlan(ch.id)],
									activityScope: zipScope(ch.id)
								})),
								{
									scope: 'library-previous',
									label: t('import.previousCharacterPage'),
									plan: libraryPlan(Math.max(0, offset - 20)),
									activityScope: listScope(Math.max(0, offset - 20))
								},
								{
									scope: 'library-next',
									label: t('import.nextCharacterPage'),
									plan: libraryPlan(offset + 20),
									activityScope: listScope(offset + 20)
								},
								{
									scope: 'library-preview',
									label: t('import.previewZip'),
									plan: [...characterZipPlan(id), ...equipmentZipPlan(id)],
									activityScope: zipScope(id)
								}
							]
						: [])
				]}
			/>{/if}
	{/snippet}

	{#if prepared}
		<label class="field"
			><span class="label">{t('import.characterName')}</span><input
				class="bu-input input"
				type="text"
				bind:value={name}
				maxlength="60"
				disabled={busy}
			/></label
		>
		{#if originalDirections.length}
			<details>
				<summary>{t('common.directions')}</summary>
				<p class="muted small">
					{t('import.directionsHint')}
				</p>
				<DirectionPresets
					active={activePreset}
					available={(preset) => availablePresets.includes(preset)}
					disabled={busy}
					onselect={choosePreset}
				/>
				{#if availablePresets.length < PRESETS.length}<p class="muted small">
						{t('import.unavailablePresets')}
					</p>{/if}
				<DirectionCompass
					label={t('import.directionsToImport')}
					{selected}
					available={availableDirections}
					mirrorSources={originalIds}
					{mirrors}
					disabled={busy}
					ontoggle={(dir) => changeDirection(dir, 'direction')}
					onmirror={(dir) => changeDirection(dir, 'mirror')}
				/>
				<p class="sr" role="status">
					{previewFacing
						? t('import.previewDirection', {
								direction: displayDirection(previewFacing.id)
							})
						: t('import.noDirections')}
				</p>
				<!-- Below the direction buttons, so turning a mirror on or off doesn't shift them. -->
				{#if replaced.length}<p
						class="bu-notice replace-note"
						data-size="compact"
						data-tone="warning"
						role="status"
					>
						{t('import.replaceDirectionArt', { directions: displayDirectionList(replaced) })}
					</p>{/if}
				{#if previewFacing && directions.length > 1}<label class="field">
						<span class="label">{t('import.previewDirectionLabel')}</span>
						<select
							class="bu-input input"
							value={previewFacing.id}
							disabled={busy}
							onchange={(event) => (facing = event.currentTarget.value as DirectionName)}
						>
							{#each directions as direction (direction.id)}<option value={direction.id}
									>{displayDirection(direction.id)}</option
								>{/each}
						</select>
					</label>{/if}
			</details>
		{/if}
	{/if}
	{#if states.length > 1}
		<div class="field">
			<label class="label" for="import-standing-state">{t('import.standingState')}</label>
			<select
				class="bu-input input"
				id="import-standing-state"
				aria-describedby="import-standing-help"
				value={stateId}
				disabled={busy}
				onchange={(e) => changeState(e.currentTarget.value)}
				>{#each states as state (state.id)}<option value={state.id}>{stateLabel(state)}</option
					>{/each}</select
			>
			<p class="faint small" id="import-standing-help">
				{t('import.standingStateHint')}
			</p>
		</div>
		<section class="state-moves" role="group" aria-labelledby="import-poses-title">
			<h3 class="section-title" id="import-poses-title">{t('import.posesTitle')}</h3>
			<p class="faint small">{t('import.posesHint')}</p>
			{#each states.filter((state) => state.id !== stateId) as state (state.id)}
				<label class="check"
					><input
						type="checkbox"
						checked={state.poseCompatible === true && !excludedPoses.includes(state.id)}
						disabled={busy || !state.poseCompatible}
						aria-describedby={state.poseCompatible === false ? 'import-pose-mismatch' : undefined}
						onchange={(event) => changePose(state.id, event.currentTarget.checked)}
					/><span>{stateLabel(state)}</span></label
				>
			{/each}
			{#if states.some((state) => state.poseCompatible === false)}
				<p class="faint small" id="import-pose-mismatch">{t('import.poseMismatch')}</p>
			{/if}
		</section>
	{/if}
	{#if states.some((state) => state.animations !== 0)}
		<section class="state-moves" role="group" aria-labelledby="import-moves-title">
			<h3 class="section-title" id="import-moves-title">{t('import.movesTitle')}</h3>
			{#if states.length > 1}<p class="faint small">{t('import.movesHint')}</p>{/if}
			{#each states.filter((state) => state.animations !== 0) as state (state.id)}
				<label class="check"
					><input
						type="checkbox"
						checked={moveStates.includes(state.id)}
						disabled={busy || (state.movesCompatible === false && !moveStates.includes(state.id))}
						aria-describedby={state.movesCompatible === false ? 'import-moves-mismatch' : undefined}
						onchange={(e) => changeMoves(state.id, e.currentTarget.checked)}
					/><span
						>{state.animations === null
							? t('import.stateMovesUnreadable', { name: stateLabel(state) })
							: t('import.stateMoves', {
									name: stateLabel(state),
									count: state.animations
								})}</span
					></label
				>
			{/each}
			{#if states.some((state) => state.movesCompatible === false)}
				<p class="faint small" id="import-moves-mismatch">{t('import.movesMismatch')}</p>
			{/if}
		</section>
	{/if}
	{#if !prepared}
		{#if source === 'device'}
			<section
				class="bu-dialog-surface import-drop"
				aria-label={t('import.dropArea')}
				aria-busy={busy}
				ondragenter={drop.enter}
				ondragleave={drop.leave}
				ondragover={drop.over}
				ondrop={drop.drop}
			>
				<FileArchive size={32} />
				<strong aria-live="polite"
					>{busy ? t('import.reading') : dragging ? t('import.release') : t('import.drop')}</strong
				>
				<span class="muted small">{t('import.dropNote')}</span>
				<button
					class="bu-action btn"
					data-variant="outline"
					disabled={busy}
					data-trail="import.chooseZip"
					onclick={() => fileInput?.click()}>{t('import.chooseZip')}</button
				>
				<input
					hidden
					type="file"
					accept=".zip,application/zip"
					aria-label={t('import.characterZip')}
					bind:this={fileInput}
					disabled={busy}
					onchange={fileChanged}
				/>
			</section>
			<p class="muted small">
				{t('import.devicePrivacy')}
			</p>
			<p class="faint small">
				{t('import.pixelLabHint')}
			</p>
		{:else}
			{#if !app.key || app.keyRejected}
				{#if libraryError}<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
						<TriangleAlert size={16} /><span>{displayMessage(libraryError)}</span><ReportButton
							error={libraryCause ?? libraryError}
						/>
					</p>{/if}
				<button
					class="bu-action btn"
					data-variant="outline"
					disabled={busy}
					data-trail="import.connect"
					onclick={() =>
						withKey(() => {
							ui.sheet = 'importPixelLab';
						})}><KeyRound size={16} />{openerLabel(t('import.connect'))}<SurfaceChevron /></button
				>
			{:else}
				<div class="library-head">
					<span class="label">{t('import.libraryTitle')}</span><span class="api-action"
						><button
							class="bu-action btn plain small"
							data-variant="quiet"
							disabled={busy || loading}
							data-trail="import.refresh"
							onclick={() => load(offset)}>{t('import.refresh')}</button
						></span
					>
				</div>
				<div class="character-library" aria-label={t('import.libraryLabel')} aria-busy={loading}>
					{#if libraryError}<p
							class="bu-notice"
							data-size="compact"
							data-tone="danger"
							role="alert"
						>
							<TriangleAlert size={16} /><span>{displayMessage(libraryError)}</span><ReportButton
								error={libraryCause ?? libraryError}
							/>
						</p>{/if}
					{#if loading}<p class="muted" role="status">{t('import.loadingCharacters')}</p>
					{:else if !characters.length && !libraryError}<p class="faint">
							{t('import.noCharacters')}
						</p>{/if}
					{#each characters as ch (ch.id)}
						<div class="api-action library-entry">
							<button
								class="library-character"
								disabled={busy || loading}
								data-trail="import.pickCharacter"
								onclick={() => fromPixelLab(ch.id)}
							>
								{#if ch.preview_url}{#key `${previewRevision}:${ch.preview_url}`}<ApiPreview
											src={ch.preview_url}
											activityScope={listScope(offset)}
										/>{/key}{/if}
								<span
									><b>{ch.name || t('import.untitledCharacter')}</b><span class="faint small"
										>{t('export.count.directions', { count: ch.directions })}</span
									></span
								>
							</button>
						</div>
					{/each}
				</div>
				<div class="library-head">
					<span class="api-action"
						><button
							class="bu-action btn icon page-button"
							data-variant="outline"
							aria-label={t('import.previousPage')}
							data-trail="import.previousPage"
							disabled={busy || loading || offset === 0}
							onclick={() => load(Math.max(0, offset - 20))}><ChevronLeft size={18} /></button
						></span
					><span class="faint small"
						>{characters.length
							? t('import.libraryRange', {
									start: offset + 1,
									end: Math.min(offset + characters.length, total),
									total
								})
							: loading
								? t('common.loading')
								: libraryError
									? t('common.unavailable')
									: t('import.libraryEmptyRange')}</span
					><span class="api-action"
						><button
							class="bu-action btn icon page-button"
							data-variant="outline"
							aria-label={t('import.nextPage')}
							data-trail="import.nextPage"
							disabled={busy || loading || offset + characters.length >= total}
							onclick={() => load(offset + 20)}><ChevronRight size={18} /></button
						></span
					>
				</div>
			{/if}
			<form
				class="form direct-import"
				onsubmit={(e) => {
					e.preventDefault();
					void fromPixelLab(id);
				}}
			>
				<label class="label" for="import-character-id">{t('import.directImport')}</label>
				<div class="direct-import-row">
					<input
						class="bu-input input"
						id="import-character-id"
						type="text"
						bind:value={id}
						placeholder={t('import.directImportPlaceholder')}
						disabled={busy}
					/>
					<span class="api-action"
						><button
							class="bu-action btn"
							data-variant="outline"
							type="submit"
							aria-label={t('import.previewCharacter')}
							data-trail="import.preview"
							disabled={busy || !id.trim()}>{t('import.preview')}</button
						></span
					>
				</div>
			</form>
		{/if}
	{:else}
		<div class="import-preview" aria-busy={busy && !saving}>
			{#if preview}<Sprite
					img={preview}
					k={Math.max(1, Math.min(3, Math.floor((256 * ui.dpr) / Math.max(preview.w, preview.h))))}
					label={t('import.previewArtwork')}
				/>{/if}
			{#if !previewValid && !busy}<p class="muted small">
					{t('import.stalePreview')}
				</p>
			{:else}<p class="muted">
					{t(equipmentItems ? 'import.previewSummary' : 'import.previewSummaryNoItems', {
						directions: t('export.count.directions', { count: directions.length }),
						states: t('import.count.states', {
							count: prepared.project.manifest.rig.animations.filter(
								(clip) => clipKind(clip) === 'state'
							).length
						}),
						moves: t('export.count.moves', {
							count: prepared.project.manifest.rig.animations.filter(
								(clip) => clipKind(clip) === 'move' && !directionChoice?.leftOut.includes(clip.id)
							).length
						}),
						items: t('import.count.separateItems', { count: equipmentItems })
					})}
				</p>{/if}
		</div>
		<!-- Another account's character still imports; PixelLab keeps its equipment to its owner, so trying again cannot help. -->
		{#if notYours(equipmentError)}<p
				class="bu-notice"
				data-size="compact"
				data-tone="warning"
				role="status"
			>
				<TriangleAlert size={16} aria-hidden="true" /><span
					>{equipmentLoss.state
						? t('import.equipment.notYoursState', { state: equipmentLoss.state })
						: equipmentLoss.some
							? t('import.equipment.notYoursSome')
							: displayMessage(errorMessage(equipmentError))}</span
				>
			</p>
		{:else if equipmentError !== undefined && !busy}<p
				class="bu-notice"
				data-size="compact"
				data-tone="warning"
				role="status"
			>
				<TriangleAlert size={16} aria-hidden="true" /><span
					>{displayMessage(errorMessage(equipmentError))}
					{equipmentLoss.state
						? t('import.equipment.withoutStateItems', { state: equipmentLoss.state })
						: equipmentLoss.some
							? t('import.equipment.withoutSomeItems')
							: t('import.equipment.withoutItems')}</span
				><button
					type="button"
					class="bu-action btn small"
					data-variant="quiet"
					data-trail="import.equipment.retry"
					onclick={retryEquipment}>{t('common.tryAgain')}</button
				>{#if equipmentProblem !== 'import.error.equipmentPending'}<ReportButton
						error={equipmentError}
					/>{/if}
			</p>
		{:else if picked && (!app.key || app.keyRejected)}<p class="faint small">
				{t('import.equipment.connect')}
			</p>{/if}
		<!-- A PixelLab paper doll's body is bare: its clothes are separate items, so the tip about painted-on clothes is moot. -->
		{#if preview && previewValid && !(prepared.format === 'pixellab' && equipmentItems)}
			<p class="bu-notice" data-size="compact" data-tone="neutral">
				<Info size={16} aria-hidden="true" />
				{#snippet actionCode()}<code>{t('appearance.action')}</code>{/snippet}
				<span class="steps"
					><RichMessage key="import.appearanceTip" slots={{ action: actionCode }} /></span
				>
			</p>
		{/if}
		{#if busy && !saving}<p class="muted" role="status">{t('import.updatingPreview')}</p>{/if}
		{#if leftOutMoves && !directionError}<p
				class="bu-notice"
				data-size="compact"
				data-tone="warning"
				role="status"
			>
				<TriangleAlert size={16} /><span>{t('import.movesLeftOut', { moves: leftOutMoves })}</span>
			</p>{/if}
		{#if directionError}<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
				<TriangleAlert size={16} /><span>{displayDirectionProblem(directionError.translation)}</span
				>
			</p>{/if}
		{#each prepared.warnings as warning, index (index)}<p
				class="bu-notice"
				data-size="compact"
				data-tone="warning"
			>
				<TriangleAlert size={16} /><span
					>{displayMessage(prepared.warningKeys?.[index] ?? warning)}</span
				>
			</p>{/each}
	{/if}
	{#if busy && (!prepared || saving)}<p class="muted" role="status">
			{saving
				? t('import.saving')
				: fetchingEquipment
					? t('import.equipment.loading')
					: t('import.preparing')}
		</p>{/if}
	{#if error}<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
			<TriangleAlert size={16} /><span>{displayDirectionProblem(error)}</span
			>{#if cause !== undefined}<ReportButton error={cause} />{/if}
		</p>{/if}
	{#snippet footer()}
		<span class="foot-note import-note">{t('import.note')}</span>
		{#if canImportAndEdit}
			<button
				class="bu-action btn"
				data-variant="outline"
				aria-haspopup="dialog"
				disabled={!previewValid || busy || !name.trim() || !!directionError}
				data-trail="import.saveAndEdit"
				onclick={() => save(true)}>{t('frameEditor.unified.importAndEdit')}</button
			>
		{/if}
		<button
			class="bu-action btn primary"
			data-variant="primary"
			disabled={!prepared || !previewValid || busy || !name.trim() || !!directionError}
			data-trail="import.save"
			onclick={() => save()}
			><Download size={16} />{busy ? t('import.working') : t('import.importCharacter')}</button
		>
	{/snippet}
</Sheet>

<style>
	:global(dialog.sheet:is(.import-browse, .import-review).center) {
		height: calc(100dvh - 48px);
	}
	:global(dialog.sheet:is(.import-browse, .import-review).bottom) {
		height: calc(100dvh - 32px);
	}
	:global(.import-browse > .sheet-body) {
		min-height: 0;
	}
	:global(.import-browse > .sheet-body > *) {
		flex-shrink: 0;
	}
	:global(.import-sheet.bottom .import-note),
	:global(.import-sheet.side .import-note) {
		display: none;
	}
	.library-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	/* The buttons to press read like keys, not as part of the sentence. */
	.steps code {
		padding: 1px 4px;
		border-radius: var(--r-ctl);
		background: var(--stage);
		font-family: var(--font-mono);
		color: var(--bu-text);
	}
	.library-entry {
		display: flex;
	}
	.library-entry > .library-character {
		flex: 1;
	}
	.character-library {
		display: grid;
		align-content: start;
		gap: 6px;
		flex: 1 1 160px;
		min-height: 160px;
		overflow-y: auto;
	}
	.page-button {
		min-width: 44px;
		min-height: 44px;
	}
	.direct-import {
		gap: 8px;
	}
	.direct-import-row {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}
	.direct-import-row > input {
		flex: 1;
		width: 0;
		min-width: 0;
		min-height: 44px;
	}
	.direct-import-row > .api-action {
		flex: none;
	}
	.direct-import-row .btn {
		min-height: 44px;
	}
	.library-character {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px;
		border: 1px solid var(--line);
		border-radius: var(--r-ctl);
		background: var(--bg-hover);
		color: var(--text);
		text-align: left;
		cursor: pointer;
		min-width: 0;
	}
	.library-character:hover {
		border-color: var(--accent);
	}
	.library-character :global(img) {
		width: 48px;
		height: 48px;
		object-fit: contain;
		image-rendering: pixelated;
	}
	.library-character > span {
		display: grid;
		gap: 3px;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.import-preview {
		display: grid;
		justify-items: center;
		gap: 8px;
		padding: 12px;
		border-radius: var(--r-ctl);
		background: var(--bg-hover);
	}
	.import-drop {
		display: grid;
		justify-items: center;
		gap: 12px;
		padding: 28px 16px;
		text-align: center;
	}
	.state-moves {
		display: grid;
		gap: 10px;
		min-width: 0;
	}
	.replace-note {
		margin-block: 12px;
	}
	.state-moves h3 {
		margin: 0;
	}
	.state-moves .check {
		align-items: flex-start;
	}
	.state-moves .check span {
		min-width: 0;
		overflow-wrap: anywhere;
	}
</style>
