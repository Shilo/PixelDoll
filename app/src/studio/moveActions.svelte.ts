import { isBodyGuideInvalidated } from '../lib/frames/body-fit-record.ts';
import { bodyMoveView } from '../lib/frames/body-move-input.ts';
import { retainMoves, retainMoveMetadata } from '../lib/rig/moves.ts';
import { appearanceReviewHold } from './appearanceSource.ts';
import { stableStringify } from '../lib/image/hash.ts';
import {
	baseHashOf,
	cellKey,
	DEFAULT_MOVE,
	storedCellHashes,
	type RigAnimation
} from '../lib/rig/rig.ts';
import { fromApi, hasAll, stateClipBase, stateClipId, stateClipName } from '../lib/rig/poses.ts';
import { STATE_CAPTURE_MODE } from '../lib/rig/setup.ts';
import { flipSkeleton } from '../lib/rig/skeleton.ts';
import { clipKind } from '../lib/runtime/timeline.js';
import type { CellKey, Manifest } from '../lib/store/manifest.ts';
import * as db from '../lib/store/db.ts';
import { assignNewClipExportId } from '../lib/store/identity.ts';
import type { StoredProject } from '../lib/store/project.ts';
import { deletedEntry, quotaError, type RecentlyDeleted } from '../lib/store/recently-deleted.ts';
import { LocalizedError, message } from '../lib/message.ts';
import { moveLabel } from './model.ts';
import { clipNameId, sameClipName, withClipWriteLock } from './clipName.ts';
import { stateAttempts } from './stateRecovery.ts';
export { clipNameId as stateCaptureId } from './clipName.ts';
import {
	deletionBlocked,
	directionEditsBlocked,
	doc,
	store,
	ui,
	gens,
	flushSave,
	openProject,
	syncStoredProject,
	pendingBodyMoveName,
	pushRecovery,
	keysToPruneAndForget,
	refreshRecentlyDeleted,
	restoreDeleted,
	toast
} from './state.svelte.ts';

/** Any saved State or Move can be the source of a new State. */
export function stateCaptureSource(manifest: Manifest, moveId: string) {
	const { rig } = manifest;
	const move = rig.animations.find((clip) => clip.id === moveId);
	const body = manifest.items.find((item) => item.id === rig.baseItem)?.layers[0];
	const cells = body?.cells?.[moveId];
	if (!move || !body?.cells || !cells) return null;
	const drawn = rig.directions.filter(({ id, mirrorOf }) => !mirrorOf && cells[id]?.some(Boolean));
	return {
		move,
		body,
		cells,
		drawn,
		version: stableStringify([move, cells, rig.baseItem, rig.directions, rig.cell, rig.pivot])
	};
}

export function stateSourceClips(manifest: Manifest | undefined) {
	if (!manifest) return [];
	const { rig } = manifest;
	const cells = manifest.items.find((item) => item.id === rig.baseItem)?.layers[0]?.cells;
	return rig.animations.filter(
		(clip) =>
			clip.frames.length > 0 &&
			rig.directions.some(({ id, mirrorOf }) => !mirrorOf && cells?.[clip.id]?.[id]?.some(Boolean))
	);
}

/** The clip id of a typed State name: built-in move names move to a prefixed id and keep their label. */
export const stateId = (name: string) => stateClipId(clipNameId(name));

/** Whether a State id or the name it was typed as matches `other`, a clip id or label. */
const sameStateName = (id: string, other: string) =>
	sameClipName(other, id) || sameClipName(other, stateClipBase(id));

/** A name is free unless the character has a clip, or a Move under review (`reviews`), with that id or label. The
 *  Standing clip's id is `default`, so both words are taken. */
export function stateCaptureNameIssue(
	manifest: Manifest,
	id: string,
	reviews: readonly string[] = []
) {
	if (!id) return 'stateCapture.invalidName';
	const names = (clip: RigAnimation) =>
		clip.id === DEFAULT_MOVE
			? [DEFAULT_MOVE, 'standing', clip.name ?? DEFAULT_MOVE]
			: [clip.id, clip.name ?? clip.id];
	if (
		manifest.rig.animations.some((clip) => names(clip).some((name) => sameStateName(id, name))) ||
		reviews.some((review) => sameStateName(id, review))
	)
		return 'stateCapture.takenName';
	return undefined;
}

/** Whether a Move with this State's id or typed name is queued or running. */
export const pendingStateName = async (projectId: string, id: string) =>
	(await pendingBodyMoveName(projectId, id)) ||
	(stateClipBase(id) !== id && (await pendingBodyMoveName(projectId, stateClipBase(id))));

export function captureState(
	projectId: string,
	moveId: string,
	position: number,
	id: string,
	sourceVersion: string
) {
	return withClipWriteLock(projectId, id, () =>
		captureStateUnlocked(projectId, moveId, position, id, sourceVersion)
	);
}

async function captureStateUnlocked(
	projectId: string,
	moveId: string,
	position: number,
	id: string,
	sourceVersion: string
) {
	const check = () => {
		if (doc.id !== projectId)
			throw new LocalizedError(
				'The selected character changed.',
				'moveRemoval.selectedCharacterChanged'
			);
		if (directionEditsBlocked(projectId))
			throw new LocalizedError(
				'Wait for the character to load and resolve pending work before capturing a state.',
				'stateCapture.blocked'
			);
	};
	const unavailable = () =>
		new LocalizedError('This frame is missing saved views.', 'stateCapture.unavailable');
	check();
	await flushSave();
	const snapshot = await db.get<StoredProject>('projects', projectId);
	if (!snapshot)
		throw new LocalizedError('This character is no longer saved.', 'detailsSheet.notSaved');
	const manifest = snapshot.manifest;
	const version = stableStringify(manifest);
	const rig = manifest.rig;
	const capture = stateCaptureSource(manifest, moveId);
	if (!capture || capture.version !== sourceVersion)
		throw new LocalizedError(
			'The source changed. Close and reopen to choose a frame from the updated Move.',
			'stateCapture.concurrentEdit'
		);
	const { move, body, cells: sourceCells, drawn } = capture;
	const frame = move.frames[position];
	if (!frame || !body.cells || !drawn.length) throw unavailable();
	const { cell } = frame;
	const nameIssue = stateCaptureNameIssue(manifest, id, Object.keys(snapshot.moveReviews ?? {}));
	if (
		nameIssue ||
		stateAttempts(snapshot).some((attempt) => sameClipName(attempt.id, id)) ||
		(await pendingStateName(projectId, id))
	)
		throw new LocalizedError(
			'Choose a different state name.',
			nameIssue ?? 'stateCapture.takenName'
		);
	const captured: typeof sourceCells = {};
	const sources: NonNullable<typeof move.sources> = {};
	const guideDenied = (dir: (typeof drawn)[number]['id'], guide: 'skeleton' | 'pose') => {
		const key: CellKey = `${moveId}/${dir}/${cell}`;
		return isBodyGuideInvalidated(manifest, snapshot.bodyFitting, key, guide);
	};
	const deniedSkeletons = new Set(
		rig.directions.filter(({ id }) => guideDenied(id, 'skeleton')).map(({ id }) => id)
	);
	const deniedAnchors = new Set(
		rig.directions
			.filter(({ id }) => deniedSkeletons.has(id) || guideDenied(id, 'pose'))
			.map(({ id }) => id)
	);
	for (const { id: dir } of drawn) {
		const hash = sourceCells[dir]?.[cell];
		if (!hash) continue;
		captured[dir] = [hash];
		const source = move.sources?.[dir];
		const measured = bodyMoveView(
			manifest,
			snapshot.bodyFitting,
			{ clip: move, cell },
			dir
		)?.keypoints;
		if (source && measured && hasAll(measured))
			sources[dir] = {
				route: source.route,
				reference: hash,
				referenceKeypoints: measured,
				keypoints: [measured],
				measured: [measured],
				provenance: source.provenance
			};
	}
	if (!Object.keys(captured).length) throw unavailable();
	for (const { id: dir, mirrorOf } of rig.directions) {
		const hash = sourceCells[dir]?.[cell];
		if (mirrorOf && captured[mirrorOf] && hash) captured[dir] = [hash];
	}
	body.cells[id] = captured;
	for (const track of Object.values(rig.anchors ?? {}))
		for (const { id: dir, mirrorOf } of rig.directions) {
			const point = track[moveId]?.[dir]?.[cell];
			if (point && captured[mirrorOf ?? dir] && !deniedAnchors.has(dir))
				(track[id] ??= {})[dir] = [point];
		}
	const name = stateClipName(id);
	const clip: RigAnimation = {
		id,
		...(name && { name }),
		kind: 'state',
		cells: 1,
		loop: false,
		frames: [{ cell: 0, ms: frame.ms }],
		source: { endpoint: 'local', mode: STATE_CAPTURE_MODE },
		...(Object.keys(sources).length ? { sources } : {})
	};
	assignNewClipExportId(clip, rig.animations);
	rig.animations.push(clip);
	const previousHash = rig.baseHash;
	rig.baseHash = await baseHashOf(rig, storedCellHashes(rig, body.cells));
	for (const item of manifest.items)
		if (item.baseHash === previousHash) item.baseHash = rig.baseHash;

	await flushSave();
	await db.update<StoredProject>('projects', projectId, (record) => {
		check();
		if (!record)
			throw new LocalizedError('This character is no longer saved.', 'detailsSheet.notSaved');
		if (
			stableStringify(record.manifest) !== version ||
			stableStringify(record.bodyFitting?.guideDenials) !==
				stableStringify(snapshot.bodyFitting?.guideDenials) ||
			Object.hasOwn(record.moveReviews ?? {}, id)
		)
			throw new LocalizedError(
				'The source changed. Close and reopen to choose a frame from the updated Move.',
				'stateCapture.concurrentEdit'
			);
		const skeletons = { ...record.skeletons };
		for (const { id: dir, mirrorOf } of rig.directions) {
			if (!captured[dir] || mirrorOf || deniedSkeletons.has(dir)) continue;
			const measured = sources[dir]?.measured?.[0];
			const skeleton =
				skeletons[cellKey(moveId, dir, cell)] ?? (measured && fromApi(measured, rig.cell));
			if (skeleton) skeletons[cellKey(id, dir, 0)] = skeleton;
		}
		for (const { id: dir, mirrorOf } of rig.directions) {
			if (!mirrorOf || !captured[mirrorOf] || deniedSkeletons.has(dir)) continue;
			const original = skeletons[cellKey(id, mirrorOf, 0)];
			const display: CellKey = `${moveId}/${dir}/${cell}`;
			const source: CellKey = `${moveId}/${mirrorOf}/${cell}`;
			const skeleton =
				skeletons[display] ??
				(original &&
				!isBodyGuideInvalidated(record.manifest, record.bodyFitting, display, 'skeleton', source)
					? flipSkeleton(original, rig.cell.w)
					: undefined);
			if (skeleton) skeletons[cellKey(id, dir, 0)] = skeleton;
		}
		if (Object.keys(skeletons).length) record.skeletons = skeletons;
		record.manifest = manifest;
		record.savedAt = new Date().toISOString();
		return record;
	});
	if (doc.id !== projectId) return syncStoredProject(projectId);
	await openProject(projectId, { quiet: true });
	if (
		doc.id === projectId &&
		store.project?.manifest.rig.animations.some((clip) => clip.id === id)
	) {
		ui.anim = id;
		ui.frame = 0;
		ui.tab = 'states';
		toast(message('stateCapture.saved'));
	}
}

export function moveDeletionBlocked(id: string): LocalizedError | '' {
	const manifest = store.project?.manifest;
	if (!manifest?.rig.animations.some((move) => move.id === id))
		return new LocalizedError('This move is no longer available.', 'moveRemoval.unavailable');
	if (id === DEFAULT_MOVE)
		return new LocalizedError(
			'Keep the standing views used to create and extend items.',
			'moveRemoval.keepStanding'
		);
	if (manifest.rig.animations.length <= 1)
		return new LocalizedError('Keep at least one move on this character.', 'moveRemoval.keepOne');
	if (doc.id.startsWith('fixture:'))
		return new LocalizedError('The demo’s moves can’t be moved to the Trash', 'moveRemoval.demo');
	if (gens.some((generation) => generation.draft.rigId === doc.id && !generation.draft.acceptedAt))
		return new LocalizedError(
			"Finish or discard this character's item drafts before moving a move to the Trash.",
			'moveRemoval.resolveDrafts'
		);
	if (
		manifest.items.some(
			(item) =>
				item.standing === id ||
				(item.route === 'ea2-anchor' && item.anchorCell?.startsWith(`${id}/`))
		)
	)
		return new LocalizedError(
			'This standing move is needed to extend existing items to new moves.',
			'moveRemoval.required'
		);
	return deletionBlocked(undefined, 'move');
}

export async function removeMove(id: string) {
	const blocked = moveDeletionBlocked(id);
	if (blocked) throw blocked;
	const projectId = doc.id;
	await flushSave();
	const snapshot = await db.get<StoredProject>('projects', projectId);
	if (!snapshot)
		throw new LocalizedError('This character is no longer saved.', 'detailsSheet.notSaved');
	if (Object.values(snapshot.appearanceEdits ?? {}).some(({ target }) => target.clip === id))
		throw appearanceReviewHold();
	const version = stableStringify(snapshot.manifest);
	const removed = snapshot.manifest.rig.animations.find((clip) => clip.id === id);
	// Named before the clip leaves the manifest: afterwards the label falls back, and the toast would not match it.
	const displayName = removed?.name || moveLabel(id);
	const ids = new Set(
		snapshot.manifest.rig.animations.map((move) => move.id).filter((move) => move !== id)
	);
	if (!ids.size)
		throw new LocalizedError('Keep at least one move on this character.', 'moveRemoval.keepOne');
	const manifest = await retainMoves(snapshot.manifest, ids);
	await flushSave();
	const prune = await keysToPruneAndForget();
	let kept: RecentlyDeleted | undefined;
	try {
		await db.update<StoredProject>(
			'projects',
			projectId,
			(record) => {
				const changed = moveDeletionBlocked(id);
				if (changed) throw changed;
				if (doc.id !== projectId)
					throw new LocalizedError(
						'The selected character changed.',
						'moveRemoval.selectedCharacterChanged'
					);
				if (!record)
					throw new LocalizedError('This character is no longer saved.', 'detailsSheet.notSaved');
				if (Object.values(record.appearanceEdits ?? {}).some(({ target }) => target.clip === id))
					throw appearanceReviewHold();
				if (stableStringify(record.manifest) !== version)
					throw new LocalizedError(
						'This character changed before the move could go to the Trash. Try again.',
						'moveRemoval.concurrentEdit'
					);
				record.manifest = manifest;
				Object.assign(record, retainMoveMetadata(record, ids));
				record.savedAt = new Date().toISOString();
				return record;
			},
			[],
			(previous) => {
				if (!previous?.manifest.rig.animations.some((clip) => clip.id === id)) return undefined;
				const entry = deletedEntry({
					kind: 'move',
					record: previous,
					name: displayName,
					context: previous.manifest.name,
					scope: { moveId: id }
				});
				kept = entry;
				return { key: entry.id, record: entry };
			},
			prune
		);
	} catch (error) {
		if ((error as DOMException)?.name === 'QuotaExceededError') throw quotaError();
		throw error;
	}
	await refreshRecentlyDeleted();
	if (doc.id === projectId) {
		// Quietly: the deleted clip stays undoable from the history as well as the notice.
		await openProject(projectId, { quiet: true });
		if (kept) pushRecovery(message('history.deleteMove', { name: displayName }), kept.id);
	}
	const label = message('state.removedName', { name: displayName });
	if (kept)
		toast(label, {
			duration: 10000,
			actionLabel: message('common.undo'),
			action: () => void restoreDeleted(kept!.id)
		});
	else toast(label);
}
