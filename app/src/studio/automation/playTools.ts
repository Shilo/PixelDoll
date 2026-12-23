// Play for AI apps: what each Play action and the mount show (render_frames playRole and mounted), and the choices
// set_play_role makes. Kept apart from settingsTools.ts so render_frames loads only what Play needs.
import { makeImg } from '../../lib/image/png.ts';
import { over, unionFrame } from '../../lib/compose/compose.ts';
import { followView } from '../../lib/compose/follow.ts';
import { stowView } from '../../lib/compose/stow.ts';
import {
	addDerivedClips,
	BREATHING,
	canBreathe,
	deriveClip,
	parseDerivedClipId
} from '../../lib/rig/derivedClips.ts';
import { DEFAULT_MOUNT, mountId, NO_MOUNT, type MountLink } from '../../lib/rig/mount-link.ts';
import type { DirectionName } from '../../lib/rig/rig.ts';
import type { Preset, Project } from '../../lib/store/manifest.ts';
import { applyRiderPose } from '../mountPreview.ts';
import { savePlay } from '../state.svelte.ts';
import { chosenClip, NO_FLIGHT, type LiveRole } from '../experience/liveRoles.ts';
import {
	DEFAULT_LIVE_LAYERING,
	LIVE_ROLES,
	type ChoiceRole,
	type LiveRoleChoices,
	type PlayChoices
} from '../../lib/store/playChoices.ts';
import {
	automaticFlight,
	flightChoice,
	footFlight,
	mountAttackClip,
	mountCanFly
} from '../experience/characterMount.ts';
import { currentLiveLayering, exportPlayRoles } from '../experience/liveViews.ts';
import { activeRiderPose, riderPoseOptions, setShowMount } from '../experience/riderPose.ts';
import { experience } from '../experience/state.svelte.ts';
import { MOUNT_MISSING_REASON, MOUNT_UNREADABLE_REASON } from '../experience/mountPlacement.ts';
import { NO_MOUNT_REASON, type MountResolution } from '../experience/mountSource.ts';
import { AgentError, type Json } from './contract.ts';
import { checkWork, groundFrame, planEvidence, type SheetCell } from './evidence.ts';

/** The clip a Play action plays in each facing (its chain, as exports write it), and the one the call shows: the first
 *  facing's. A made clip becomes an ordinary clip of a copy, as exports make it. A breath moves the rows of what is
 *  drawn, so its copy is made from the character as drawn, `stowed` or not (`drawn`). */
export async function playClip(p: Project, role: LiveRole, dirs: DirectionName[], stowed = false) {
	const candidates = exportPlayRoles(p)?.[role] ?? [];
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
	const drawn = !!made?.breath,
		source = !drawn ? p : stowed ? stowView(followView(p)) : followView(p);
	const copy = made ? await addDerivedClips(source, [made]) : undefined;
	return {
		project: copy?.project ?? p,
		drawn,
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
	if (mount.kind === 'none') throw new AgentError(NO_MOUNT_REASON, 'not_ready');
	const riders = dirs.map((facing) => ({
		facing,
		rider: mountedRider(p, outfit, { facing, stowed, mount })
	}));
	const views = riders.map(({ rider }) => (typeof rider === 'string' ? null : rider));
	const drawn = views.filter((rider) => !!rider);
	if (!drawn.length)
		throw new AgentError(
			riders.find(({ rider }) => typeof rider === 'string')?.rider?.toString() ??
				'Nothing can be drawn on the mount for these directions.',
			'not_ready'
		);
	const mountPut = [...new Set(drawn.flatMap(({ mountStowHidden }) => mountStowHidden))];
	// Every facing shares its standing ground, so the riders line up.
	const frame = unionFrame(drawn.map(({ image, ground }) => groundFrame(image, ground)));
	checkWork(drawn.length, frame);
	const cells = riders.map(({ rider }): SheetCell => {
		if (!rider || typeof rider === 'string') return { image: null, covered: false };
		const image = makeImg(frame.w, frame.h),
			at = groundFrame(rider.image, rider.ground);
		over(image, rider.image, frame.x - at.x, frame.y - at.y);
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

/** A character's Fly animation, as Play mode and Mount settings show it: `onFoot` is the clip it flies with by itself,
 *  `canFly` whether it flies when ridden. */
const flight = (p: Project, choices: LiveRoleChoices | undefined) => ({
	clipId: flightChoice(p.manifest.rig.animations, choices) ?? null,
	automatic: automaticFlight(p.manifest.rig.animations, choices) ?? null,
	onFoot: footFlight(p.manifest.rig.animations, choices) ?? null,
	canFly: mountCanFly(p, choices)
});
/** Why the linked mount does not show, or undefined when it does or the character rides nothing. */
export const mountProblem = ({ kind }: MountResolution) =>
	kind === 'missing'
		? `${MOUNT_MISSING_REASON}. Restore it if list_trash has it, or choose another with set_play_role mount.`
		: kind === 'unreadable'
			? MOUNT_UNREADABLE_REASON
			: undefined;
/** The mount a character links, as set_play_role and inspect_character report it. `source` is that link loaded: without
 *  it only the link is known. */
const mountFacts = (link: MountLink | undefined, source?: MountResolution) => {
	const mount = source?.kind === 'character' ? source.mount : undefined,
		choices = mount?.roles,
		problem = source && mountProblem(source);
	return {
		mount: mountId(link),
		...(source && {
			mountFly: mount ? flight(mount.project, choices) : null,
			mountAttack:
				(mount && mountAttackClip(mount.project.manifest.rig.animations, choices)) ?? null
		}),
		...(problem && { mountProblem: problem })
	};
};
/** mountFacts of a saved character, its mount read now. */
export const linkedMount = async (project: Project) =>
	mountFacts(
		project.manifest.rig.mount,
		await (await import('../mountLink.svelte.ts')).loadedMount(project)
	);
/** A Fly clipId: a saved Move or State, NO_FLIGHT, or empty for Automatic. */
function checkFlight(p: Project, clipId: string, field: string) {
	if (
		clipId &&
		clipId !== NO_FLIGHT &&
		!p.manifest.rig.animations.some((clip) => clip.id === clipId)
	)
		throw new AgentError(
			`${field}: choose a saved Move or State of ${p.manifest.name}, "${NO_FLIGHT}" for no flight, or empty for Automatic.`,
			'not_found'
		);
}

/** set_play_role: an action's clip, the Riding pose, attack layering, the mount, its Fly clip and who attacks, each
 *  optional; with none, the current choices. */
export async function setPlayRole(id: string, project: Project, args: Record<string, unknown>) {
	const { animations } = project.manifest.rig;
	if ((args.role === undefined) !== (args.clipId === undefined))
		throw new AgentError('Give role and clipId together.');
	// Everything is checked first, so a refused call changes nothing.
	const clipId = String(args.clipId ?? '');
	if (args.role === 'fly') checkFlight(project, clipId, 'clipId');
	else if (clipId === BREATHING) {
		if (args.role !== 'idle' || !canBreathe(animations))
			throw new AgentError(
				`"${BREATHING}" is for role idle, on a character whose Standing holds one pose.`,
				'not_ready'
			);
	} else if (clipId && !animations.some((clip) => clip.id === clipId))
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
	const target = args.mount === undefined ? undefined : String(args.mount) || DEFAULT_MOUNT;
	const mountFly = args.mountFly === undefined ? undefined : String(args.mountFly);
	const mountAttacks = args.attackWith === undefined ? undefined : args.attackWith === 'mount';
	// Only a mount change, its Fly clip, its attack (asked for or saved) or reading every choice loads the mount, so a call
	// that sets something else never waits for it.
	const reads = Object.keys(args).every((key) => key === 'characterId');
	const mounts =
		target !== undefined ||
		mountFly !== undefined ||
		(mountAttacks ?? project.manifest.play?.mountAttacks) ||
		reads
			? await Promise.all([import('../mountLink.svelte.ts'), import('../state.svelte.ts')])
			: undefined;
	if (
		mounts &&
		target !== undefined &&
		target !== NO_MOUNT &&
		!mounts[0].mountChoices().some((ref) => ref.id === target)
	)
		throw new AgentError(
			`Choose a characterId from list_characters, an empty mount for the default Griffin, or "${NO_MOUNT}" to ride nothing.`,
			'not_found'
		);
	// Named outright, so the Griffin demo, bundled with no mount, can still choose the Griffin; saveMountLink stores the
	// default as no link.
	const linked = target === undefined ? project.manifest.rig.mount : { character: target };
	// The mount as it will be ridden, read before anything changes so its Fly clip is checked against its own moves.
	const ridden = mounts
		? await mounts[0].loadedMount({
				...project,
				manifest: { ...project.manifest, rig: { ...project.manifest.rig, mount: linked } }
			})
		: undefined;
	if (mountFly !== undefined || mountAttacks) {
		if (ridden?.kind === 'none')
			throw new AgentError(
				'This character rides no mount, so there is none to fly or attack. Give it a mount with mount, or leave mountFly and attackWith mount out.',
				'not_ready'
			);
		if (ridden?.kind !== 'character')
			throw new AgentError(
				'The mount is gone or cannot be read, so mountFly and attackWith mount cannot be checked. Choose another with mount, restore it from Trash, or try again.',
				'not_ready'
			);
		if (mountFly !== undefined) checkFlight(ridden.mount.project, mountFly, 'mountFly');
		if (mountFly !== undefined && args.role === 'fly' && ridden.mount.id === id)
			throw new AgentError(
				'This character rides itself, so role fly and mountFly set the same Fly clip. Give only one.'
			);
		// Riding itself, the role this call sets is its mount's too.
		const roles =
			ridden.mount.id === id && args.role !== undefined
				? { ...ridden.mount.roles, [String(args.role)]: clipId || undefined }
				: ridden.mount.roles;
		if (mountAttacks && !mountAttackClip(ridden.mount.project.manifest.rig.animations, roles))
			throw new AgentError(
				'The mount has no Attack of its own, so its rider attacks. Choose its Attack with role attack on that character, or another mount.',
				'not_ready'
			);
	}
	// The only write another tab's change can refuse, so it goes first.
	if (mounts && target !== undefined) await mounts[1].saveMountLink(id, { character: target });
	const role = args.role as ChoiceRole | undefined;
	const { walkWhileAttacking, waist } = args as { walkWhileAttacking?: boolean; waist?: number };
	const change = (play: PlayChoices): PlayChoices => {
		const layering = play.layering ?? DEFAULT_LIVE_LAYERING;
		return {
			...play,
			...(role && { roles: { ...play.roles, [role]: clipId } }),
			...(pose !== undefined && { ridingPose: pose }),
			...(mountAttacks !== undefined && { mountAttacks: mountAttacks || undefined }),
			layering: { on: walkWhileAttacking ?? layering.on, waist: waist ?? layering.waist }
		};
	};
	const chosen = [role, pose, mountAttacks, walkWhileAttacking, waist].some(
		(value) => value !== undefined
	);
	let play = chosen ? await savePlay(id, change) : project.manifest.play;
	if (mountFly !== undefined && ridden?.kind === 'character') {
		const flown = await savePlay(ridden.mount.id, ({ roles, ...rest }) => ({
			...rest,
			roles: { ...roles, fly: mountFly }
		}));
		if (ridden.mount.id === id) play = flown;
	}
	// Choosing a mount shows it; No mount leaves the shared Show mount choice alone.
	const saved = target === undefined || target === NO_MOUNT || setShowMount(true);
	if (target !== undefined) applyRiderPose();
	// The character as saved now, with its mount read again when this changed the mount's own choices.
	const now = {
		...project,
		manifest: { ...project.manifest, play, rig: { ...project.manifest.rig, mount: linked } }
	};
	const source =
		mounts &&
		ridden?.kind === 'character' &&
		(mountFly !== undefined || (chosen && ridden.mount.id === id))
			? await mounts[0].loadedMount(now)
			: ridden;
	const layering = currentLiveLayering(now.manifest);
	const facts = mountFacts(linked, source);
	const attackWith = play?.mountAttacks ? 'mount' : 'rider';
	return {
		characterId: id,
		...(role && {
			role,
			clipId: String(args.clipId) || null,
			candidates: (role === 'fly' ? [] : (exportPlayRoles(now)?.[role] ?? [])).map(
				({ clip, directions }) => ({
					clip,
					directions,
					derivedFrom: parseDerivedClipId(clip)?.source ?? null
				})
			)
		}),
		roles: LIVE_ROLES.map((role) => ({
			role,
			clipId: chosenClip(animations, play?.roles, role) ?? null
		})),
		ridingPose: activeRiderPose(now.manifest) ?? null,
		ridingPoseChoices: poses.filter(({ missing }) => !missing.length).map(({ id }) => id),
		walkWhileAttacking: layering.on,
		waist: layering.waist,
		fly: flight(project, play?.roles),
		...facts,
		attackWith,
		// The choice is kept for a mount that can use it.
		...(source &&
			attackWith === 'mount' &&
			!facts.mountAttack && {
				attackWithNote: `The rider attacks for now. ${
					source.kind === 'none'
						? 'This character rides no mount.'
						: (facts.mountProblem ?? 'The mount has no Attack of its own.')
				}`
			}),
		saved,
		warning: saved
			? null
			: 'The mount shows in this tab only. The browser could not save Show mount.'
	} satisfies Json;
}
