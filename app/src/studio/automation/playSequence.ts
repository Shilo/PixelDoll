// render_play_sequence: Play (Top-down or Side-scroller) run through a script instead of live input. The script holds
// inputs as a person would (a walk, a held attack or jump) and the shared Play step (playStep.ts) advances at the stage's
// frame rate, so the frames are the ones Studio shows for the same inputs.
import { t } from 'whisper-i18n/svelte';
import { makeImg, type Img } from '../../lib/image/png.ts';
import { over, unionFrame } from '../../lib/compose/compose.ts';
import { downloadFilename } from '../../lib/export/download-filename.ts';
import type { DirectionName, Preset, Project } from '../../lib/store/manifest.ts';
import { previewBounds } from '../experience/bounds.ts';
import { rideImage } from '../experience/castMount.ts';
import { currentLiveClips, currentLiveLayering } from '../experience/liveViews.ts';
import { mountPlacement } from '../experience/mountPlacement.ts';
import { ridesMount } from '../../lib/rig/mount-link.ts';
import {
	mountMotion,
	NO_MOUNT_REASON,
	resolveMount,
	type MountResolution
} from '../experience/mountSource.ts';
import { directionInfo, unit, type Vector } from '../experience/movement.ts';
import { mountFacing, playCarrier, PlayStep, type PlayScene } from '../experience/playStep.ts';
import {
	buildPresentation,
	renderPresentation,
	withDerivedClips,
	type RenderedPresentation
} from '../experience/presentation.ts';
import { activeRiderPose } from '../experience/riderPose.ts';
import { experience } from '../experience/state.svelte.ts';
import { encodeShareMedia, SHARE_SCALES } from '../shareMedia.ts';
import { activeStoredProject, ui } from '../state.svelte.ts';
import { AgentError, checkAbort, type Json, type ToolHandler } from './contract.ts';
import { checkWork, groundFrame, planEvidence, type SheetCell } from './evidence.ts';
import { mountProblem } from './playTools.ts';

/** The stage's frame time: the script steps Play as a 60 Hz display does. */
const TICK_MS = 1000 / 60;
export const MAX_SEQUENCE_MS = 20_000;

export interface PlayScriptStep {
	action: 'idle' | 'walk' | 'run' | 'jump' | 'attack' | 'attackUp' | 'attackDown';
	/** Travel for walk, run and jump; aim for attack. */
	direction?: DirectionName;
	/** Travel while attacking. */
	travel?: DirectionName;
	/** Fly for this step; left out, a mount follows the saved Preview preference and a character on foot stays down. */
	flying?: boolean;
	durationMs: number;
}

/** One drawn moment: the image, its standing ground and how far a jump or flight lifts it. */
export interface PlayShot {
	image: Img | null;
	ground: { x: number; y: number };
	lift: number;
	step: number;
	clip: string | null;
	direction: DirectionName | null;
	cell: number;
	layered: boolean;
	fallback: string;
	hidden: string[];
	/** The same on the mount, by its own item IDs. */
	mountHidden: string[];
	/** Held items Stow hides here: no stowed look, or one that cannot show in this frame. */
	stowHidden: string[];
	/** The same on the mount, by its own item IDs. */
	mountStowHidden: string[];
	mountClip?: string;
	/** The mount attacks, not its rider. */
	mountAttacks: boolean;
	/** Why a mounted script shows no mount here. */
	mountIssue?: string;
}

const vector = (direction: DirectionName, side: boolean): Vector => {
	const { x, y } = directionInfo(direction)!.vector;
	return unit({ x, y: side ? 0 : y });
};

/** Refuses a script Play cannot run as written, before anything is drawn. */
export function checkScript(steps: PlayScriptStep[], side: boolean) {
	const total = steps.reduce((sum, step) => sum + step.durationMs, 0);
	if (total > MAX_SEQUENCE_MS)
		throw new AgentError(`The steps last ${total} ms; keep them within ${MAX_SEQUENCE_MS} ms.`);
	steps.forEach((step, i) => {
		const at = `Step ${i + 1} (${step.action})`;
		const travels = step.action === 'walk' || step.action === 'run';
		if (travels && !step.direction) throw new AgentError(`${at} needs a direction.`);
		if (['idle', 'attackUp', 'attackDown'].includes(step.action) && step.direction)
			throw new AgentError(`${at} takes no direction.`);
		if (step.travel && !step.action.startsWith('attack'))
			throw new AgentError(`${at}: travel is for attacks; walk, run and jump travel by direction.`);
		if ((step.action === 'attackUp' || step.action === 'attackDown') && !side)
			throw new AgentError(
				`${at} is a Side-scroller action. In top-down, attack with a direction.`
			);
		const moving = travels || step.action === 'jump' ? step.direction : step.travel;
		if (side && moving && !vector(moving, true).x)
			throw new AgentError(`${at}: Side-scroller travels east or west, not ${moving}.`);
	});
	return total;
}

/** Whether each step flies: its own choice, else for a mount that can the saved Preview preference. */
const flights = (scene: PlayScene, steps: PlayScriptStep[]) =>
	steps.map(
		({ flying }) => !!scene.lift && (flying ?? (scene.mounted && mountMotion(false).flying))
	);

/** Runs the script and draws every `frameMs`. `play` and `scene` are Studio's own step and scene; `stowed` puts held
 *  items away for the whole script, as Stow does in Play (an attack keeps them away). */
export function runScript(
	project: Project,
	scene: PlayScene,
	steps: PlayScriptStep[],
	frameMs: number,
	play = new PlayStep(),
	stowed = false,
	/** The mount already loaded for this script. */
	mount?: MountResolution,
	/** Told of every attack that could not play, by the step that asked for it: a drawn frame can miss it. */
	refused?: (step: number, reason: string) => void
): PlayShot[] {
	const a = scene.availability,
		bounds = previewBounds(project),
		shots: PlayShot[] = [],
		flown = flights(scene, steps);
	const source = mount ?? (scene.mounted ? resolveMount(project) : undefined);
	// A script that starts in flight starts at its height; a later change takes off or lands as Play does.
	if (flown[0]) play.altitude = scene.lift!;
	let reference: DirectionName | undefined = scene.facing,
		t = 0,
		next = frameMs,
		key = '',
		rendered: RenderedPresentation | null = null,
		// An attack asked for right after another waits its turn, so its answer can come in a later step.
		asked = 0;
	steps.forEach((step, index) => {
		const actions = play.actions;
		const attack = step.action.startsWith('attack');
		if (attack) {
			asked = index;
			actions.hold('script', () =>
				step.action === 'attackUp'
					? { x: 0, y: 1 }
					: step.action === 'attackDown'
						? { x: 0, y: -1 }
						: step.direction
							? vector(step.direction, false)
							: { x: 0, y: 0 }
			);
		}
		if (step.action === 'jump') actions.holdJump('script');
		const travel = attack ? step.travel : step.action === 'idle' ? undefined : step.direction;
		const velocity = travel ? vector(travel, scene.side) : { x: 0, y: 0 };
		const end = t + step.durationMs;
		while (t < end - 1e-6) {
			const dt = Math.min(TICK_MS, end - t, next - t);
			t += dt;
			const frame = play.advance(
				scene,
				{ velocity, sprinting: step.action === 'run', flying: flown[index] },
				dt
			);
			if (frame.attack && 'failure' in frame.attack) {
				const { failure } = frame.attack;
				refused?.(
					asked,
					failure.kind === 'no-attack'
						? 'no Attack art'
						: `${scene.mountAttacks ? 'the mount has ' : ''}no ${failure.move} facing ${failure.direction}`
				);
			}
			const p = frame.presentation,
				lower = frame.lower;
			const nextKey = JSON.stringify([
				p.kind,
				p.clip,
				p.direction,
				frame.cell,
				lower && [lower.pose.clip, lower.pose.direction, lower.cell, lower.waist]
			]);
			if (nextKey !== key) {
				key = nextKey;
				rendered = renderPresentation(a, scene.items, p, frame.cell, undefined, lower, stowed);
				if (lower) play.rendered(rendered);
			}
			reference ??= frame.loco.direction ?? undefined;
			const place = source
				? mountPlacement(
						project,
						mountFacing(frame.loco, reference ?? p.direction!),
						p,
						bounds,
						undefined,
						{ ...play.mountMotion(frame), stowed },
						source
					)
				: null;
			const mountIndex = play.mountFrame(place?.view ?? undefined, frame, dt);
			if (t < next - 1e-6) continue;
			next += frameMs;
			const result = rendered!;
			let image = result.image,
				ground = { x: 0, y: 0 };
			if (image && place?.view && p.clip && p.direction && mountIndex !== undefined)
				({ image, ground } = rideImage(
					project,
					place,
					result,
					image,
					p.clip,
					p.direction,
					mountIndex
				));
			else if (image) {
				const origin = bounds.facings.get(p.direction ?? reference!);
				ground = { x: result.frame.x + (origin?.x ?? 0), y: result.frame.y + (origin?.y ?? 0) };
			}
			// One standing height for the whole flight, as the stage lifts it.
			const standing = bounds.facings.get(reference!)?.standingHeight ?? bounds.body.h;
			const mountAttacks = !!frame.mountMotion.attack,
				swing = !mountAttacks && actions.attack;
			shots.push({
				image,
				ground,
				// A flying mount's own drawing already stands above its ground.
				lift: Math.round(
					actions.jump.height * standing + frame.altitude - (place?.view?.lift ?? 0)
				),
				step: index,
				// A made clip is named by its made id (walk~attack), as set_play_role lists it.
				clip: frame.action?.derived ?? p.sequence?.derived ?? p.clip,
				direction: p.direction,
				cell: frame.cell,
				layered: !!lower && result.attackLayered === true,
				fallback: swing ? play.attackFallback : '',
				hidden: [...new Set(result.hiddenItems.map((item) => item.variantOf ?? item.id))],
				mountHidden: (place?.view?.hiddenItems ?? []).map((item) => item.variantOf ?? item.id),
				stowHidden: [...new Set((result.stowHidden ?? []).map((item) => item.id))],
				mountStowHidden: (place?.view?.stowHidden ?? []).map((item) => item.id),
				mountAttacks,
				...(place?.view?.clip && { mountClip: place.view.clip }),
				...(place && !place.view && { mountIssue: place.failure.reason })
			});
		}
		if (attack) actions.release('script');
		if (step.action === 'jump') actions.releaseJump('script');
	});
	return shots;
}

/** The shots on one canvas, standing on one ground point, each lifted by its jump or flight. */
function stage(shots: PlayShot[]) {
	const drawn = shots.filter((shot): shot is PlayShot & { image: Img } => !!shot.image);
	if (!drawn.length) throw new AgentError('Play draws nothing for this character.', 'not_ready');
	const standing = (drawing: Img, { ground, lift }: PlayShot) =>
		groundFrame(drawing, { x: ground.x, y: ground.y + lift });
	const { x, y, w, h } = unionFrame(drawn.map((shot) => standing(shot.image, shot)));
	return shots.map((shot) => {
		const image = makeImg(w, Math.max(y, h));
		if (shot.image) {
			const at = standing(shot.image, shot);
			over(image, shot.image, x - at.x, y - at.y);
		}
		return image;
	});
}

const unique = <T>(values: T[]) => [...new Set(values)];

export const renderPlaySequence: ToolHandler = async (args, signal, _session, clientName) => {
	const gif = args.output === 'gif';
	if (!gif && (args.delivery !== undefined || args.requestId !== undefined))
		throw new AgentError('delivery and requestId save a GIF: add output gif or leave them out.');
	if (gif && args.imageIndex !== undefined)
		throw new AgentError('imageIndex pages frames: leave it out for a GIF.');
	const side = args.mode === 'side',
		mounted = args.mounted === true,
		stowed = args.stowed === true,
		steps = args.steps as PlayScriptStep[],
		fps = Number(args.fps ?? 12),
		scale = Number(args.scale ?? (gif ? 2 : 4));
	if (gif && !SHARE_SCALES.some((value) => value === scale))
		throw new AgentError(`A GIF scale is one of ${SHARE_SCALES.join(', ')}.`);
	const total = checkScript(steps, side),
		frameMs = 1000 / fps,
		count = Math.floor(total / frameMs + 1e-6);
	if (!count)
		throw new AgentError('The steps are shorter than one frame. Lengthen them or raise fps.');
	const artifacts = gif ? await import('./artifactTools.ts') : undefined;
	const to = await artifacts?.destination(
		args,
		{ tool: 'render_play_sequence', ...args, delivery: undefined, requestId: undefined },
		signal,
		clientName
	);
	const scope: Record<string, Json> = {
		mode: side ? 'side' : 'topdown',
		...to?.scope
	};
	const recovered = await to?.recover();
	if (recovered)
		return artifacts!.savedResult({ ...artifacts!.namedCharacter(args), ...scope }, recovered);
	const { look } = await import('./freeTools.ts');
	const c = await look(args.characterId, signal);
	const project = c.project,
		{ animations } = project.manifest.rig;
	checkWork(count, previewBounds(project).body);
	const roles = currentLiveClips(project.manifest);
	if (mounted && !ridesMount(project.manifest.rig.mount))
		throw new AgentError(NO_MOUNT_REASON, 'not_ready');
	const mount = mounted
		? await (await import('../mountLink.svelte.ts')).loadedMount(project)
		: undefined;
	const scene: PlayScene = {
		availability: withDerivedClips(
			buildPresentation(
				project,
				c.open ? { bodyFitting: activeStoredProject()?.bodyFitting } : undefined
			),
			roles
		),
		roles,
		side,
		...playCarrier(
			project,
			project.manifest.play?.roles,
			mount,
			project.manifest.play?.mountAttacks
		),
		riderPose: activeRiderPose(project.manifest),
		items: c.outfit as Preset['items'],
		layering: currentLiveLayering(project.manifest),
		facing: c.open ? ui.dir : undefined
	};
	const grounded = scene.lift ? -1 : steps.findIndex((step) => step.flying);
	if (grounded >= 0)
		throw new AgentError(
			`Step ${grounded + 1} cannot fly: ${
				scene.mounted
					? 'the mount has no flight animation. Choose one with set_play_role mountFly'
					: 'Fly is off for this character. Turn it on with set_play_role role fly'
			}, or leave flying out.`,
			'not_ready'
		);
	const flown = flights(scene, steps);
	checkAbort(signal);
	const refusals = steps.map((): string[] => []);
	const shots = runScript(
		project,
		scene,
		steps,
		frameMs,
		undefined,
		stowed,
		mount,
		(step, reason) => refusals[step].push(reason)
	);
	const images = stage(shots);
	const summary = steps.map((step, i) => {
		const own = shots.filter((shot) => shot.step === i);
		const attacking = own.filter((shot) => shot.fallback !== '' || shot.layered);
		const mountClips = unique(own.flatMap((shot) => (shot.mountClip ? [shot.mountClip] : [])));
		return {
			...step,
			...(flown[i] && { flying: true }),
			frames: own.length,
			firstFrame: shots.indexOf(own[0]),
			shown: unique(own.map((shot) => `${shot.clip ?? 'none'} ${shot.direction ?? ''}`.trim())),
			...(mountClips.length > 0 && { mountClips }),
			...(own.some((shot) => shot.mountAttacks) && { attacker: 'mount' }),
			...(attacking.length && {
				attackLayered: attacking.some((shot) => shot.layered),
				drawnWhole: unique(attacking.map((shot) => shot.fallback).filter(Boolean))
			}),
			hiddenItems: unique(own.flatMap((shot) => shot.hidden)),
			...(mounted && { mountHiddenItems: unique(own.flatMap((shot) => shot.mountHidden)) }),
			...(stowed && { stowHidden: unique(own.flatMap((shot) => shot.stowHidden)) }),
			...(stowed &&
				mounted && { mountStowHidden: unique(own.flatMap((shot) => shot.mountStowHidden)) }),
			// Accepted, as Play accepts the same input, but it steers a rider's arm and not the mount's body.
			...(scene.mountAttacks &&
				step.action.startsWith('attack') &&
				(step.action !== 'attack' || step.direction) && {
					note: 'The mount swings the way it faces, so this aim had no effect. A walk step turns it first.'
				}),
			problems: unique([...refusals[i], ...own.flatMap((shot) => shot.mountIssue ?? [])])
		} as Json;
	});
	const problem = mount && mountProblem(mount);
	const facts = {
		characterId: c.id,
		...scope,
		mounted: scene.mounted,
		...(problem && { mountProblem: problem }),
		...(stowed && { stowed: true }),
		fps,
		frames: shots.length,
		durationMs: total,
		outfit: c.outfit as Json,
		steps: summary,
		note: `Frames show the character in place on one ground line; a jump or flight lifts it. hiddenItems are worn items with no art for what was shown${mounted ? '; mountHiddenItems are the same for the mount, by its own item IDs' : ''}.${stowed ? ` stowHidden are held items with no stowed look to show there${mounted ? '; mountStowHidden are the same for the mount, by its own item IDs' : ''}.` : ''}`
	};
	if (to) {
		checkAbort(signal);
		const bytes = await encodeShareMedia(
			{
				frames: images.map((image) => ({ image, ms: Math.round(frameMs) })),
				still: images[0],
				animated: true,
				grid: false,
				previewRows: 1,
				omitted: [],
				empty: false,
				mime: 'image/gif',
				extension: 'gif'
			},
			scale,
			signal
		);
		const filename = downloadFilename(
			[project.manifest.name, t(side ? 'toolbar.viewSide' : 'toolbar.viewTopDown')],
			'.gif'
		);
		const saved = await to.write({ bytes, filename, kind: 'gif' });
		const result = artifacts!.savedResult(scope, saved);
		return { data: { ...(result.data as Record<string, Json>), ...facts } };
	}
	const perRow = Math.max(...summary.map((step) => (step as { frames: number }).frames));
	const frame = { w: images[0].w, h: images[0].h };
	const pages = planEvidence(
		[
			{
				label: `${project.manifest.name}: ${side ? 'side-scroller' : 'top-down'}${scene.mounted ? ', mounted' : ''}${stowed ? ', stowed' : ''}`,
				kind: 'frames',
				axes: { rows: 'step', columns: 'frame' },
				columns: Array.from({ length: perRow }, (_, i) => String(i)),
				rows: steps.map((step, i) => {
					const own = images.filter((_, n) => shots[n].step === i);
					const cells: SheetCell[] = Array.from({ length: perRow }, (_, n) =>
						n < own.length ? { image: own[n], covered: true } : { image: null, covered: false }
					);
					return {
						label: `${i + 1} ${step.action}${step.direction ? ` ${step.direction}` : ''}`,
						cells
					};
				})
			}
		],
		frame,
		scale
	);
	const imageIndex = args.imageIndex as number | undefined;
	if (imageIndex !== undefined && imageIndex >= pages.length)
		throw new AgentError(`imageIndex is outside the evidence list (0 to ${pages.length - 1}).`);
	const selected = imageIndex === undefined ? pages : [pages[imageIndex]];
	return {
		data: { ...facts, evidence: pages.map(({ meta }) => meta) },
		images: selected.map(({ spec, meta }) => ({
			label: meta.label,
			width: meta.width,
			height: meta.height,
			scale: meta.scale,
			page: spec
		}))
	};
};
