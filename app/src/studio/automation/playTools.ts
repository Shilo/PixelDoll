// Play for AI apps: what each Play action and the mount show (render_frames playRole and mounted), and the choices
// set_play_role makes. Kept apart from settingsTools.ts so render_frames loads only what Play needs.
import { makeImg } from '../../lib/image/png.ts';
import { over } from '../../lib/compose/compose.ts';
import { addDerivedClips, deriveClip, parseDerivedClipId } from '../../lib/rig/derivedClips.ts';
import { DEFAULT_MOUNT, mountId } from '../../lib/rig/mount-link.ts';
import type { DirectionName } from '../../lib/rig/rig.ts';
import type { Preset, Project } from '../../lib/store/manifest.ts';
import { applyRiderPose } from '../mountPreview.ts';
import { chosenClip, LIVE_ROLES, type LiveRole } from '../experience/liveRoles.ts';
import {
	chooseLiveLayering,
	chooseLiveRole,
	currentLiveLayering,
	currentLiveRoleChoices,
	exportPlayRoles
} from '../experience/liveViews.ts';
import {
	activeRiderPose,
	riderPoseOptions,
	setRidingPose,
	setShowMount
} from '../experience/riderPose.ts';
import { experience } from '../experience/state.svelte.ts';
import { AgentError, type Json } from './contract.ts';
import { checkWork, planEvidence, type SheetCell } from './evidence.ts';

/** The clip a Play action plays in each facing (its chain, as exports write it), and the one the call shows: the first
 *  facing's. A made attack or jump becomes an ordinary clip of a copy, as exports make it. */
export function playClip(id: string, p: Project, role: LiveRole, dirs: DirectionName[]) {
	const candidates = exportPlayRoles(id, p)?.[role] ?? [];
	const byDirection = Object.fromEntries(
		dirs.map((d) => [d, candidates.find(({ directions }) => directions.includes(d))?.clip ?? null])
	);
	const first = dirs.map((d) => byDirection[d]).find((clip) => clip !== null);
	if (!first)
		throw new AgentError(
			`Play has no clip for ${role} in these directions, so the body holds its pose. set_play_role chooses one.`,
			'not_found'
		);
	const derived = parseDerivedClipId(first);
	const made = derived && deriveClip(p, first);
	const copy = made ? addDerivedClips(p, [made]) : undefined;
	return {
		project: copy?.project ?? p,
		clip: copy?.ids.get(first) ?? first,
		clipId: derived?.source ?? first,
		dirs: dirs.filter((d) => byDirection[d] === first),
		facts: {
			role,
			madeFrom: derived ? { clipId: derived.source, as: derived.recipe } : null,
			byDirection: Object.fromEntries(
				Object.entries(byDirection).map(([d, clip]) => [
					d,
					clip && (parseDerivedClipId(clip)?.source ?? clip)
				])
			),
			note: 'Shown: the facings that play the first facing’s clip. null holds the pose. Ask for the others by directions.'
		} as Json
	};
}

/** The rider on its mount, one facing per column, as Play draws its first step (mountedRider); `stowed` puts
 *  held items away, as Stow does on the mount. */
export async function renderMounted(
	id: string,
	p: Project,
	outfit: Preset['items'],
	dirs: DirectionName[],
	scale: number,
	imageIndex?: number,
	stowed = false
) {
	const [{ mountedRider }, { loadedMount }] = await Promise.all([
		import('../experience/castMount.ts'),
		import('../mountLink.svelte.ts')
	]);
	const mount = await loadedMount(p);
	const riders = dirs.map((facing) => ({
		facing,
		rider: mountedRider(id, p, outfit, { facing, stowed, mount })
	}));
	const drawn = riders.flatMap(({ rider }) => (rider && typeof rider !== 'string' ? [rider] : []));
	if (!drawn.length)
		throw new AgentError(
			riders.find(({ rider }) => typeof rider === 'string')?.rider?.toString() ??
				'Nothing can be drawn on the mount for these directions.',
			'not_ready'
		);
	const mountPut = [...new Set(drawn.flatMap(({ mountStowHidden }) => mountStowHidden))];
	// Every facing shares its standing ground, so the riders line up.
	const x = Math.max(...drawn.map(({ ground }) => ground.x)),
		y = Math.max(...drawn.map(({ ground }) => ground.y));
	const frame = {
		x,
		y,
		w: x + Math.max(...drawn.map(({ image, ground }) => image.w - ground.x)),
		h: y + Math.max(...drawn.map(({ image, ground }) => image.h - ground.y))
	};
	checkWork(drawn.length, frame);
	const cells = riders.map(({ rider }): SheetCell => {
		if (!rider || typeof rider === 'string') return { image: null, covered: false };
		const image = makeImg(frame.w, frame.h);
		over(image, rider.image, x - rider.ground.x, y - rider.ground.y);
		return { image, covered: true };
	});
	const pages = planEvidence(
		[
			{
				label: `${p.manifest.name}: mounted${stowed ? ' (stowed)' : ''}`,
				kind: 'frames',
				axes: { rows: '', columns: 'direction' },
				columns: dirs,
				rows: [{ label: 'riding', cells }]
			}
		],
		frame,
		scale
	);
	if (imageIndex !== undefined && imageIndex >= pages.length)
		throw new AgentError(`imageIndex is outside the evidence list (0 to ${pages.length - 1}).`);
	const selected = imageIndex === undefined ? pages : [pages[imageIndex]];
	return {
		data: {
			characterId: id,
			mounted: riders.map(({ facing, rider }): Json =>
				rider && typeof rider !== 'string'
					? { direction: facing, clipId: rider.clip, drawnFacing: rider.direction }
					: { direction: facing, hidden: rider ?? 'Nothing to draw.' }
			),
			shownInPlay: experience.mountShown,
			...(stowed && { stowed: true, ...(mountPut.length && { mountStowHidden: mountPut }) }),
			legs: experience.mountLegs,
			outfit: outfit as Json,
			evidence: pages.map(({ meta }) => meta)
		},
		images: selected.map(({ spec, meta }) => ({
			label: meta.label,
			width: meta.width,
			height: meta.height,
			scale: meta.scale,
			page: spec
		}))
	};
}

/** set_play_role: an action's clip, the Riding pose, attack layering and the mount, each optional; with none, the
 *  current choices. */
export async function setPlayRole(id: string, project: Project, args: Record<string, unknown>) {
	const { animations } = project.manifest.rig;
	if ((args.role === undefined) !== (args.clipId === undefined))
		throw new AgentError('Give role and clipId together.');
	// Everything is checked first, so a refused call changes nothing.
	const clipId = String(args.clipId ?? '');
	if (clipId && !animations.some((clip) => clip.id === clipId))
		throw new AgentError('Choose a saved Move or State from inspect_character.', 'not_found');
	const poses = riderPoseOptions(project.manifest);
	const pose = args.ridingPose === undefined ? undefined : String(args.ridingPose);
	if (pose) {
		const option = poses.find((option) => option.id === pose);
		if (!option)
			throw new AgentError(
				`No Riding pose "${pose}". Choices: ${poses.map((option) => option.id).join(', ') || 'none'}.`,
				'not_found'
			);
		if (option.missing.length)
			throw new AgentError(
				`"${pose}" has no complete body frames facing ${option.missing.join(', ')}, so it cannot be the Riding pose.`,
				'not_ready'
			);
	}
	let linked = project.manifest.rig.mount;
	if (args.mount !== undefined) {
		const target = String(args.mount) || DEFAULT_MOUNT;
		const [{ mountChoices }, { saveMountLink }] = await Promise.all([
			import('../mountLink.svelte.ts'),
			import('../state.svelte.ts')
		]);
		if (!mountChoices().some((ref) => ref.id === target))
			throw new AgentError(
				'Choose a characterId from list_characters, or an empty mount for the default Griffin.',
				'not_found'
			);
		// The only write that can be refused (another tab changed the link), so it goes before the preferences.
		// The default saves no link (mount-link.ts).
		linked = target === DEFAULT_MOUNT ? undefined : { character: target };
		await saveMountLink(id, linked ?? null);
	}
	// Each applies even when the browser refuses to save an earlier one.
	const writes: boolean[] = [];
	if (args.role !== undefined) writes.push(chooseLiveRole(id, args.role as LiveRole, clipId));
	if (pose !== undefined) writes.push(setRidingPose(id, pose));
	if (args.walkWhileAttacking !== undefined || args.waist !== undefined) {
		const current = currentLiveLayering(id);
		writes.push(
			chooseLiveLayering(id, {
				on: (args.walkWhileAttacking as boolean | undefined) ?? current.on,
				waist: (args.waist as number | undefined) ?? current.waist
			})
		);
	}
	if (args.mount !== undefined) writes.push(setShowMount(true));
	if (pose !== undefined || args.mount !== undefined) applyRiderPose();
	const saved = writes.every(Boolean);
	const choices = currentLiveRoleChoices(id);
	const role = args.role as LiveRole | undefined;
	const layering = currentLiveLayering(id);
	return {
		characterId: id,
		...(role && {
			role,
			clipId: String(args.clipId) || null,
			candidates: (exportPlayRoles(id, project)?.[role] ?? []).map(({ clip, directions }) => ({
				clip,
				directions,
				derivedFrom: parseDerivedClipId(clip)?.source ?? null
			}))
		}),
		roles: LIVE_ROLES.map((role) => ({
			role,
			clipId: chosenClip(animations, choices, role) ?? null
		})),
		ridingPose: activeRiderPose(id, project.manifest) ?? null,
		ridingPoseChoices: poses.filter(({ missing }) => !missing.length).map(({ id }) => id),
		walkWhileAttacking: layering.on,
		waist: layering.waist,
		mount: mountId(linked),
		saved,
		warning: saved ? null : 'The choice applies in this tab. The browser could not save it.'
	} satisfies Json;
}
