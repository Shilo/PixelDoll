<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { t } from 'whisper-i18n/svelte';
	import { contextMenu } from '../../lib/input/contextMenu.ts';
	import CharacterThumb from './CharacterThumb.svelte';
	import CastReflection from './CastReflection.svelte';
	import SelectionRing from './SelectionRing.svelte';
	import { ui } from '../state.svelte.ts';
	import {
		carouselFrames,
		carouselRoute,
		castHitReach,
		castPose,
		castTransform
	} from './carousel.ts';
	import { castLook, castStill } from './castMount.ts';
	import { watchSizes } from '../watchSizes.ts';
	import { groundedThumb } from './thumbnails.svelte.ts';
	type Entry = { p: { id: string; name: string }; offset: number };
	type Actor = Entry & { leaving?: boolean; exitDirection?: number };
	let {
		entries,
		context,
		size,
		span = 1,
		direction,
		name,
		zoom = 1,
		cameraX,
		cameraRise = 0,
		cameraOffset = { x: 0, y: 0 },
		culledOffsets = [],
		floorHorizon,
		floorFocal,
		select,
		oncharacteractions
	}: {
		entries: Entry[];
		context: string;
		size: number;
		span?: number;
		direction: number;
		name: string;
		zoom?: number;
		cameraX?: number;
		/** Distance from the cast's frame-bottom line to the painted zoom pivot. */
		cameraRise?: number;
		cameraOffset?: { x: number; y: number };
		culledOffsets?: number[];
		floorHorizon: number;
		floorFocal: number;
		select: (id: string, activate: boolean, side?: number) => void;
		oncharacteractions: (source: HTMLElement, id: string) => void;
	} = $props();
	let width = $state(0),
		height = $state(0);
	const watchCast = (node: HTMLElement) =>
		watchSizes([node], () => {
			width = node.clientWidth;
			height = node.clientHeight;
		});
	let actors = $state.raw<Actor[]>([]);
	const nodes = new Map<string, HTMLButtonElement>();
	const reflections = new Map<string, HTMLElement>();
	const reflectionAnimations = new Map<string, Animation>();
	const animations = new Map<string, Animation>();
	let previous: Entry[] = [];
	const hero = $derived(entries.find((entry) => !entry.offset)?.p.id);
	const heroArt = $derived(groundedThumb(size, castStill(hero ?? ''), ui.dpr));
	const artwork = $derived(
		JSON.stringify(entries.map(({ p }) => groundedThumb(size, castStill(p.id), ui.dpr)))
	);
	let geometry = '';
	let generation = 0;
	let pressed: { id: string; activate: boolean } | null = null;
	function register(id: string) {
		return (node: HTMLButtonElement) => {
			nodes.set(id, node);
			return () => {
				if (nodes.get(id) === node) nodes.delete(id);
			};
		};
	}
	function cancel() {
		for (const animation of animations.values()) animation.cancel();
		animations.clear();
		for (const animation of reflectionAnimations.values()) animation.cancel();
		reflectionAnimations.clear();
	}
	function registerReflection(id: string) {
		return (node: HTMLElement) => {
			reflections.set(id, node);
			return () => {
				if (reflections.get(id) === node) reflections.delete(id);
			};
		};
	}
	onDestroy(() => {
		generation++;
		cancel();
	});
	$effect(() => {
		const next = entries;
		const art = JSON.parse(artwork) as ReturnType<typeof groundedThumb>[];
		const layout = [context, width, height, size, span, ui.dpr, prefersReducedMotion.current].join(
			'\0'
		);
		const forward = untrack(() => direction) || 1;
		untrack(() => {
			void reconcile(next, layout, forward, heroArt, art);
		});
	});
	async function reconcile(
		next: Entry[],
		layout: string,
		forward: number,
		hero: ReturnType<typeof groundedThumb>,
		artwork: ReturnType<typeof groundedThumb>[]
	) {
		const epoch = ++generation;
		const old = previous;
		const shifts = next.flatMap((actor) => {
			const before = old.find((entry) => entry.p.id === actor.p.id);
			const shift = before ? actor.offset - before.offset : 0;
			return shift * forward < 0 ? [shift] : [];
		});
		const shift = shifts.sort((left, right) => Math.abs(left) - Math.abs(right))[0] ?? -forward;
		const moving =
			geometry === layout &&
			!prefersReducedMotion.current &&
			width > 0 &&
			next.length > 1 &&
			old.length > 1 &&
			old.find((actor) => !actor.offset)?.p.id !== next.find((actor) => !actor.offset)?.p.id;
		const poses = new Map<string, { transform: string; opacity: string }>();
		const durations = new Map<string, number>();
		for (const [id, node] of nodes) {
			const style = getComputedStyle(node);
			poses.set(id, { transform: style.transform, opacity: style.opacity });
			const animation = animations.get(id);
			if (animation)
				durations.set(
					id,
					Math.max(
						0,
						Number(animation.effect!.getTiming().duration) - Number(animation.currentTime)
					)
				);
		}
		cancel();
		geometry = layout;
		previous = next;
		const exits = moving
			? actors.filter(
					(actor) =>
						!next.some((entry) => entry.p.id === actor.p.id) &&
						(!actor.leaving || (durations.get(actor.p.id) ?? 0) > 0)
				)
			: [];
		for (const actor of exits) {
			const node = nodes.get(actor.p.id);
			if (node === document.activeElement)
				node?.closest<HTMLElement>('.selection-world')?.focus({ preventScroll: true });
		}
		actors = [
			...next,
			...exits.map((actor) => {
				const sampled = poses.get(actor.p.id);
				const side = sampled ? Math.sign(new DOMMatrixReadOnly(sampled.transform).m41) : 0;
				return {
					...actor,
					leaving: true,
					exitDirection: actor.exitDirection ?? (-side || forward)
				};
			})
		];
		await tick();
		if (epoch !== generation) return;
		const placed: { id: string; x: number; scale: number; l: number; r: number }[] = [];
		for (const actor of actors) {
			const node = nodes.get(actor.p.id);
			if (!node) continue;
			const side =
				artwork[next.findIndex((entry) => entry.p.id === actor.p.id)] ??
				groundedThumb(size, castStill(actor.p.id), ui.dpr);
			const poseAt = (offset: number) => castPose(offset, width, size, span, { hero, side });
			const before = old.find((entry) => entry.p.id === actor.p.id);
			const route = carouselRoute(before?.offset ?? actor.offset, actor.offset, shift);
			const slots = {
				exit: poseAt(actor.leaving ? -2 * (actor.exitDirection ?? forward) : route.exit),
				enter: poseAt(route.enter)
			};
			const pose = actor.leaving ? slots.exit : poseAt(actor.offset);
			const endpoint = castTransform(pose);
			if (!actor.leaving)
				placed.push({ id: actor.p.id, x: pose.x, scale: pose.scale, l: side.l, r: side.r });
			node.style.transform = endpoint;
			node.style.opacity = actor.leaving ? '0' : '1';
			const reflection = reflections.get(actor.p.id);
			if (reflection) {
				reflection.style.transform = endpoint;
				reflection.style.opacity = node.style.opacity;
			}
			if (!moving) continue;
			const from = poses.get(actor.p.id) ?? {
				transform: castTransform(slots.enter),
				opacity: '0'
			};
			const wrap = Boolean(
				!actor.leaving &&
				before &&
				route.wrap &&
				(new DOMMatrixReadOnly(from.transform).m41 - pose.x) * shift > 0
			);
			const frames = carouselFrames(from, pose, slots, wrap);
			if (actor.leaving) frames[frames.length - 1].opacity = 0;
			const animation = node.animate(frames, {
				duration:
					actor.leaving && exits.find((entry) => entry.p.id === actor.p.id)?.leaving
						? (durations.get(actor.p.id) ?? 220)
						: 220,
				easing: wrap ? 'linear' : 'cubic-bezier(0.16, 1, 0.3, 1)'
			});
			animations.set(actor.p.id, animation);
			if (reflection)
				reflectionAnimations.set(
					actor.p.id,
					reflection.animate(frames, animation.effect!.getTiming())
				);
			animation.onfinish = () => {
				if (epoch !== generation) return;
				animations.delete(actor.p.id);
				if (actor.leaving) actors = actors.filter((entry) => entry.p.id !== actor.p.id);
			};
		}
		const reach = castHitReach(placed);
		for (const actor of actors) {
			const node = nodes.get(actor.p.id);
			if (!node) continue;
			const edges = reach.get(actor.p.id) ?? { left: 0, right: 0 };
			node.style.setProperty('--cast-reach-left', `${edges.left}px`);
			node.style.setProperty('--cast-reach-right', `${edges.right}px`);
		}
	}
	function clicked(event: MouseEvent, actor: Actor) {
		const activate = event.detail && pressed?.id === actor.p.id ? pressed.activate : !actor.offset;
		pressed = null;
		select(actor.p.id, activate, actor.offset);
	}
</script>

<div class="cast" {@attach watchCast}>
	<div
		class="cast-camera"
		style:transform="translate({cameraOffset.x}px, {cameraOffset.y}px) scale({zoom})"
		style:transform-origin="{cameraX ?? width / 2}px calc(100% - {cameraRise}px)"
	>
		{#each actors as actor (actor.p.id)}
			{@const culled = !!actor.offset && culledOffsets.includes(actor.offset)}
			{@const art = groundedThumb(size, castStill(actor.p.id), ui.dpr)}
			<div
				{@attach registerReflection(actor.p.id)}
				class="cast-reflection-actor"
				aria-hidden="true"
				style:visibility={culled ? 'hidden' : undefined}
				style:width="{size}px"
				style:margin-left="{-size / 2}px"
			>
				<div
					class="cast-art"
					style:width="{size}px"
					style:transform="translate({art.x}px, {art.y}px) scale({art.scale})"
				>
					<CastReflection
						id={actor.p.id}
						{size}
						floorY={castPose(actor.offset, width, size, span).y}
						horizon={floorHorizon}
						focal={floorFocal}
					/>
				</div>
			</div>
			<button
				{@attach register(actor.p.id)}
				{@attach contextMenu((source) => oncharacteractions(source, actor.p.id))}
				class="cast-character carousel-character"
				class:chosen={!actor.offset && !actor.leaving}
				data-character-id={actor.p.id}
				data-mounted={castLook(actor.p.id)?.mounted || undefined}
				data-stowed={castLook(actor.p.id)?.stowed || undefined}
				inert={actor.leaving || culled}
				aria-hidden={actor.leaving || culled ? 'true' : undefined}
				style:visibility={culled ? 'hidden' : undefined}
				aria-label={actor.offset
					? t('experience.selectName', { name: actor.p.name })
					: t('experience.customizeName', { name })}
				style:width="{art.r - art.l}px"
				style:height="{Math.max(0, -art.t)}px"
				style:margin-left="{art.l}px"
				style:transform-origin="{-art.l}px 100%"
				onpointerdown={() => {
					pressed = { id: actor.p.id, activate: !actor.offset };
				}}
				onpointercancel={() => {
					pressed = null;
				}}
				onclick={(event) => clicked(event, actor)}
			>
				<span class="cast-hit cast-hit-left" aria-hidden="true"></span>
				<span class="cast-hit cast-hit-right" aria-hidden="true"></span>
				<div
					class="cast-art"
					style:width="{size}px"
					style:left="{-size / 2 - art.l}px"
					style:transform="translate({art.x}px, {art.y}px) scale({art.scale})"
				>
					<CharacterThumb id={actor.p.id} name={actor.p.name} {size} mounted trim={false} />
				</div>
			</button>
			{#if actor.offset && !actor.leaving && hero}
				<SelectionRing
					{size}
					{span}
					{width}
					{zoom}
					{floorHorizon}
					{floorFocal}
					id={actor.p.id}
					offset={actor.offset}
					heroId={hero}
				/>
			{/if}
		{/each}
		{#if hero}
			<SelectionRing {size} {span} {width} {zoom} {floorHorizon} {floorFocal} id={hero} />
		{/if}
	</div>
</div>

<style>
	.cast-camera {
		position: absolute;
		inset: 0;
	}
	.cast-art {
		position: absolute;
		bottom: 0;
		transform-origin: 50% 100%;
		pointer-events: none;
	}
	.cast-hit {
		position: absolute;
		bottom: 0;
		height: 100%;
	}
	.cast-hit-left {
		right: 100%;
		width: var(--cast-reach-left, 0px);
	}
	.cast-hit-right {
		left: 100%;
		width: var(--cast-reach-right, 0px);
	}

	.cast-character.carousel-character,
	.cast-reflection-actor {
		position: absolute;
		left: 50%;
		bottom: 0;
		max-width: none;
		margin-bottom: 0;
		transform-origin: 50% 100%;
	}
	button.carousel-character {
		z-index: 1;
	}
	.cast-reflection-actor {
		z-index: 0;
		pointer-events: none;
	}
</style>
