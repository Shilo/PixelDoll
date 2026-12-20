// The Import page of New move and New State: reads a PixelDoll character ZIP (a move's Download ZIP, a backup, or a friend's
// character) and brings its moves and States into the open character. Same body: free, frames and matching items as they
// are. Another body: a move's motion can redraw this character, paid like Add a move (lib/rig/moveImport.ts). The sheet
// holds it, so its review survives paging back to the form and returning.
import { LocalizedError, errorKey, errorMessage, message, type Message } from '../lib/message.ts';
import { lazy } from '../lib/lazy.ts';
import { app, getKeyRevision } from '../lib/app.svelte.ts';
import { downloadCharacter, downloadEquipment } from '../lib/pixellab/library.ts';
import { readEquippedCharacter } from '../lib/store/pixelLabEquipment.ts';
import { loadProject, type StoredProject } from '../lib/store/project.ts';
import type { Img } from '../lib/image/png.ts';
import type { ImportedCharacter } from '../lib/store/import.ts';
import type { MoveImportPlan, MoveImportRow } from '../lib/rig/moveImport.ts';
import type { RigAnimation } from '../lib/store/manifest.ts';
import { clipNameId } from './clipName.ts';
import { moveLabel } from './model.ts';
import { displayMove } from './displayMove.ts';
import { stateAttempts } from './stateRecovery.ts';
import { formatList } from './displayDirectionProblem.ts';
import { fileDrop } from './fileDrop.ts';
import { readZipFiles } from './zipImport.ts';
import { isArtFile } from './artFile.ts';
import {
	activeStoredProject,
	doc,
	flushSave,
	importMoves,
	moveImportBlocked,
	pendingMoves,
	store,
	toast,
	ui
} from './state.svelte.ts';

export const importableMove = (row: MoveImportRow) => row.action === 'add' || row.action === 'copy';

type PixelLabSource = {
	pixelLabId: string;
	projectId: string;
	revision: number;
	kind: 'move' | 'state';
};

function checkPixelLabSource(source: PixelLabSource) {
	if (
		getKeyRevision() !== source.revision ||
		!app.key ||
		app.keyRejected ||
		activeStoredProject(source.projectId)?.character?.id !== source.pixelLabId
	)
		throw new LocalizedError(
			'The linked character or PixelLab connection changed. Try again.',
			'moveImport.pixelLabChanged'
		);
}

function canRetryPixelLab(error: unknown): boolean {
	const key = errorKey(error);
	if (key === 'import.error.pixelLabExport' || key === 'import.error.equipmentExport') {
		const vars = error instanceof LocalizedError && error.translation.vars;
		const status = vars && 'status' in vars ? Number(vars.status) : NaN;
		return (
			(status === 404 && key === 'import.error.equipmentExport') ||
			status === 408 ||
			status === 429 ||
			status >= 500
		);
	}
	return (
		key === 'import.error.pixelLabPending' ||
		key === 'import.error.equipmentPending' ||
		key === 'moveImport.pixelLabChanged'
	);
}

/** The ZIP's moves and States against the character as saved now, and the record the plan was made on. */
export async function planZipMoves(
	projectId: string,
	imported: ImportedCharacter,
	compareEquipment = false
) {
	const { planMoveImport } = await lazy(() => import('../lib/rig/moveImport.ts'));
	await flushSave();
	const { rec, project } = await loadProject(projectId);
	const plan = await planMoveImport({ record: rec, images: project.images }, imported, {
		label: moveLabel,
		compareEquipment,
		idOf: clipNameId,
		taken: [
			...Object.keys(rec.moveReviews ?? {}),
			...stateAttempts(rec).map((attempt) => attempt.id),
			...pendingMoves(projectId).map((spec) => spec.id)
		]
	});
	return { rec, plan };
}

export class MoveImporter {
	/** Images instead of a ZIP: lined up and drawn on in the drawing surface. */
	private readonly art?: (files: readonly File[]) => void;
	constructor(art?: (files: readonly File[]) => void) {
		this.art = art;
	}
	busy = $state(false);
	dragging = $state(false);
	error = $state<string | Message>('');
	cause = $state<unknown>();
	warnings = $state.raw<(Message | string)[]>([]);
	retry = $state(false);
	saving = $state(false);
	review = $state.raw<{
		projectId: string;
		rec: StoredProject;
		plan: MoveImportPlan;
		clips: readonly RigAnimation[];
		frames: Map<string, Img>;
		source: { files: File[] } | PixelLabSource;
		sourceName: string;
	}>();
	chosen = $state<string[]>([]);
	readonly blocked = $derived(this.review ? moveImportBlocked(this.review.projectId) : '');
	readonly rows = $derived(this.review?.plan.rows ?? []);
	readonly ready = $derived(!!this.review && this.rows.some(importableMove));
	/** The sheet closed: late results are dropped. */
	gone = false;
	private request?: AbortController;
	private loadingSource?: PixelLabSource;
	readonly drop = fileDrop(
		() => this.busy,
		(active) => (this.dragging = active),
		(files) => void this.read(files)
	);

	private fail(e: unknown) {
		this.error = errorMessage(e);
		this.cause = e instanceof LocalizedError ? undefined : e;
	}

	close() {
		this.gone = true;
		this.request?.abort();
	}

	checkSource(source = this.loadingSource ?? this.review?.source) {
		if (!source || 'files' in source) return true;
		try {
			checkPixelLabSource(source);
			return true;
		} catch (error) {
			this.request?.abort();
			this.review = undefined;
			this.chosen = [];
			this.warnings = [];
			this.retry = true;
			this.fail(error);
			return false;
		}
	}

	private async preview(
		projectId: string,
		imported: ImportedCharacter,
		source: { files: File[] } | PixelLabSource
	) {
		const linked = !('files' in source);
		const { rec, plan } = await planZipMoves(projectId, imported, linked);
		if (this.gone) return;
		if (linked) {
			checkPixelLabSource(source);
			if (rec.character?.id !== source.pixelLabId)
				throw new LocalizedError(
					'The linked character changed. Try again.',
					'moveImport.pixelLabChanged'
				);
			plan.rows = plan.rows.filter((row) => row.kind === source.kind);
		}
		const m = imported.project.manifest,
			base = m.items.find((item) => item.id === m.rig.baseItem),
			dir = m.rig.directions.find((d) => !d.mirrorOf)?.id;
		const frames = new Map<string, Img>();
		for (const row of plan.rows) {
			const hash = dir && base?.layers[0]?.cells?.[row.id]?.[dir]?.find(Boolean);
			const image = hash && imported.project.images.get(hash);
			if (image) frames.set(row.id, image);
		}
		this.review = {
			projectId,
			rec,
			plan,
			clips: m.rig.animations,
			frames,
			source,
			sourceName: imported.states?.find((state) => state.id === imported.stateId)?.name ?? m.name
		};
		this.chosen = plan.rows.filter(importableMove).map((row) => row.id);
	}

	async readPixelLab(pixelLabId: string, kind: PixelLabSource['kind']) {
		if (this.busy) return;
		const source = { pixelLabId, projectId: doc.id, revision: getKeyRevision(), kind };
		const request = new AbortController();
		this.request = request;
		this.loadingSource = source;
		this.review = undefined;
		this.chosen = [];
		this.warnings = [];
		this.retry = false;
		this.error = '';
		this.cause = undefined;
		this.busy = true;
		const requestFailures = new Set<unknown>();
		const download = async <T>(read: () => Promise<T>) => {
			try {
				return await read();
			} catch (error) {
				if (
					error instanceof TypeError ||
					(error instanceof DOMException && error.name === 'TimeoutError')
				)
					requestFailures.add(error);
				throw error;
			}
		};
		const canRetry = (error: unknown) => requestFailures.has(error) || canRetryPixelLab(error);
		try {
			checkPixelLabSource(source);
			const activity = {
				title: message(kind === 'state' ? 'moveImport.importStates' : 'moveImport.importMoves'),
				activityScope: `linked-clip-import:${crypto.randomUUID()}`
			};
			const key = app.key;
			const data = await download(() => downloadCharacter(pixelLabId, request.signal, activity));
			checkPixelLabSource(source);
			const read = await readEquippedCharacter(
				data,
				pixelLabId,
				kind === 'move' ? [pixelLabId] : [],
				kind === 'state' ? { exclude: [] } : [],
				(id) => {
					checkPixelLabSource(source);
					return download(() => downloadEquipment(key, id, request.signal, activity));
				},
				(id) => kind === 'state' || id.toLowerCase() === pixelLabId.toLowerCase(),
				{ aborted: () => request.signal.aborted }
			);
			if (request.signal.aborted) return;
			await this.preview(source.projectId, read.result, source);
			if (request.signal.aborted) return;
			this.warnings = read.result.warnings.map(
				(warning, i) => read.result.warningKeys?.[i] ?? warning
			);
			const keptStates = new Set(
				read.result.states
					?.filter((state) => state.poseCompatible !== false)
					.map(({ id }) => id.toLowerCase())
			);
			const failures = [...read.failures.entries()]
				.filter(([id]) => keptStates.has(id.toLowerCase()))
				.map(([, error]) => error);
			if (read.failure) failures.push(read.failure);
			const unowned = (error: unknown) => errorKey(error) === 'import.error.equipmentNotYours';
			if (failures.some(unowned))
				this.warnings = [
					...this.warnings,
					message(
						unowned(read.failure)
							? 'import.error.equipmentNotYours'
							: 'import.equipment.notYoursSome'
					)
				];
			if (failures.some((error) => !unowned(error)) || read.others) {
				this.retry = failures.some(canRetry);
				this.warnings = [...this.warnings, message('moveImport.pixelLabEquipment')];
			}
			if (kind === 'state' && read.result.states?.some((state) => state.poseCompatible === false))
				this.warnings = [...this.warnings, message('moveImport.pixelLabStatesLeftOut')];
		} catch (error) {
			if (!request.signal.aborted) {
				this.retry = canRetry(error);
				this.fail(error);
			}
		} finally {
			this.request = undefined;
			this.loadingSource = undefined;
			if (!this.gone) this.busy = false;
		}
	}
	async read(files: readonly File[]) {
		if (this.busy) return;
		this.error = '';
		this.cause = undefined;
		if (this.art && files.length && files.every(isArtFile)) {
			this.art(files);
			return;
		}
		this.busy = true;
		try {
			const projectId = doc.id;
			const imported = await readZipFiles(files);
			await this.preview(projectId, imported, { files: [...files] });
		} catch (e) {
			if (!this.gone) this.fail(e);
		} finally {
			if (!this.gone) this.busy = false;
		}
	}
	toggle(id: string, on: boolean) {
		this.chosen = on ? [...this.chosen, id] : this.chosen.filter((entry) => entry !== id);
	}
	async save() {
		const review = this.review;
		if (!review || !this.chosen.length || this.busy || this.blocked || !this.checkSource()) return;
		this.busy = true;
		this.error = '';
		this.saving = true;
		try {
			const source = review.source;
			const added = await importMoves(
				review.projectId,
				review.plan,
				this.chosen,
				review.rec,
				'files' in source ? undefined : () => checkPixelLabSource(source)
			);
			const clips = store.project?.manifest.rig.animations ?? [];
			toast(
				message('moveImport.imported', {
					names: formatList(added.map((entry) => displayMove(entry.id, clips)))
				}),
				{ tone: 'success' }
			);
			if (added[0]) ui.anim = added[0].id;
			ui.sheet = null;
		} catch (e) {
			if (this.gone) return;
			if (!('files' in review.source) && errorKey(e) === 'moveImport.errors.changed') {
				this.error = message('moveImport.pixelLabChanged');
				this.retry = true;
			} else this.fail(e);
		} finally {
			this.saving = false;
			if (!this.gone) this.busy = false;
		}
	}
}
