<script lang="ts">
	// The drawing surface of drawing.svelte.ts: one Pixiful host session per request. A frame per facing and frame,
	// two layers: what to draw on (protected) and the art (the only writable layer). Save hands the art back; the request
	// makes the thing from it. Close discards, after Pixiful asks about unsaved work.
	import {
		definePixelEditor,
		type HostChrome,
		type HostChromeControl,
		type HostEditorCommand,
		type HostEditorController,
		type HostSessionInput
	} from 'pixiful';
	import { tick, untrack } from 'svelte';
	import { formatNumber, getLocale, t } from 'whisper-i18n/svelte';
	import { appBuildDetails } from '../lib/app-build.ts';
	import { colorAt, paintSwatches } from '../lib/frames/unified-projection.ts';
	import { displayMessage } from '../lib/i18n.ts';
	import { makeImg, type Img } from '../lib/image/png.ts';
	import { errorMessage } from '../lib/message.ts';
	import type { DirectionName } from '../lib/rig/rig.ts';
	import { displayDirection } from './displayDirection.ts';
	import type { DrawingRequest } from './drawing.svelte.ts';
	import { claimSheetExit } from './sheetExit.ts';
	import { ui } from './state.svelte.ts';

	let {
		request,
		close
	}: {
		request: DrawingRequest;
		close: (saved: boolean) => void;
	} = $props();

	const ART = 'art';
	const UNDER = 'under';
	/** Enough shades for the swatch strip; a photo's thousands would bury it. */
	const MAX_SWATCHES = 256;
	const frameKey = (facing: DirectionName, frame: number) => `${facing}/${frame}`;

	let controller = $state.raw<HostEditorController>();
	let editorHost:
		| { requestClose(): Promise<boolean>; setLocale(locale: string | null): Promise<boolean> }
		| undefined;
	let facing = $state(untrack(() => request.facing));
	let frames = $state(untrack(() => request.frames));
	let edited = $state(false);
	let dirty = $state(false);
	let busy = $state(false);
	let preview = $state(false);
	let error = $state('');
	let resize: (count: number) => void = () => {};
	let togglePreview: () => void = () => {};

	function requestSurfaceExit() {
		if (busy) return;
		if (!controller) close(false);
		else if (!controller.dismissTransient()) {
			if (preview) togglePreview();
			else void editorHost?.requestClose();
		}
	}

	function mountSurface(dialog: HTMLDialogElement) {
		const release = claimSheetExit({ close: requestSurfaceExit });
		const isolateKeys = (event: KeyboardEvent) => event.stopPropagation();
		dialog.addEventListener('keydown', isolateKeys);
		dialog.showModal();
		return () => {
			release();
			dialog.removeEventListener('keydown', isolateKeys);
			dialog.close();
		};
	}

	const chrome = $derived.by<HostChrome>(() => {
		const controls: HostChromeControl[] = [];
		if (request.facings.length > 1)
			controls.push({
				id: 'facing',
				kind: 'select',
				label: t('imageEditor.unified.direction'),
				value: facing,
				options: request.facings.map((value) => ({ value, label: displayDirection(value) })),
				onChange(value) {
					const occurrence = controller?.getState().activeOccurrence ?? 0;
					controller?.setActiveClip(value, Math.min(occurrence, frames - 1));
				}
			});
		const range = request.framesRange;
		if (range)
			controls.push({
				id: 'frames',
				kind: 'select',
				label: t('drawing.frames'),
				disabled: busy,
				value: String(frames),
				options: Array.from({ length: range.max - range.min + 1 }, (_, i) => ({
					value: String(range.min + i),
					label: formatNumber(range.min + i)
				})),
				onChange: (value) => resize(Number(value))
			});
		return {
			controls: request.extract
				? [
						{
							id: 'preview-item',
							kind: 'button',
							label: t('drawing.previewItem'),
							pressed: preview,
							disabled: busy,
							onClick: () => togglePreview()
						}
					]
				: undefined,
			timelineControls: controls,
			renameLayers: false,
			status: error
				? { text: error, tone: 'error' }
				: edited
					? undefined
					: {
							text: [request.imported ? t('drawing.placeHint') : request.hint, request.notice]
								.filter(Boolean)
								.join(' '),
							tone: 'info'
						}
		};
	});
	$effect(() => controller?.setHostChrome(chrome));
	$effect(() => void editorHost?.setLocale(getLocale()));
	// Nothing of a drawing is stored until Save, so leaving the page asks first.
	$effect(() => {
		if (!dirty) return;
		const warn = (event: BeforeUnloadEvent) => event.preventDefault();
		window.addEventListener('beforeunload', warn);
		return () => window.removeEventListener('beforeunload', warn);
	});

	function palette(images: Iterable<Img | undefined>) {
		const colors = new Set<number>();
		for (const image of images) {
			if (!image) continue;
			for (let i = 0; i < image.data.length && colors.size < MAX_SWATCHES; i += 4)
				if (image.data[i + 3]) colors.add(colorAt(image.data, i));
		}
		return colors.size ? paintSwatches([...colors]) : undefined;
	}

	function session(
		art: (facing: DirectionName, frame: number) => Img | undefined,
		count: number,
		at: DirectionName
	): HostSessionInput {
		const { width, height, under, facings, frameMs } = request;
		const keys = facings.flatMap((f) =>
			Array.from({ length: count }, (_, frame) => ({ facing: f, frame }))
		);
		const underImages = keys.map(({ facing: f, frame }) => under?.image(f, frame));
		const artImages = keys.map(({ facing: f, frame }) => art(f, frame));
		return {
			width,
			height,
			title: request.title,
			layers: [
				...(under ? [{ key: UNDER, name: under.name }] : []),
				{ key: ART, name: request.art.name, opacity: request.extract ? 0.5 : undefined }
			],
			frames: keys.map(({ facing: f, frame }) => ({ key: frameKey(f, frame), duration: frameMs })),
			cels: keys.flatMap(({ facing: f, frame }, i) => [
				...(underImages[i]
					? [{ layer: UNDER, frame: frameKey(f, frame), width, height, data: underImages[i].data }]
					: []),
				{ layer: ART, frame: frameKey(f, frame), width, height, data: artImages[i]?.data }
			]),
			palette: request.extract
				? ['#ff4cc5', '#32f4ea']
				: palette([...artImages, ...(under?.guide ? [] : underImages)]),
			target: { layer: ART, frame: frameKey(at, 0) }
		};
	}

	function mountEditor(container: HTMLDivElement) {
		const Editor = definePixelEditor('pixiful-editor');
		const host = new Editor();
		editorHost = host;
		host.inert = true;
		host.setAttribute('safe-area', '');
		host.options = {
			chrome: 'full',
			hostBuildDetails: [appBuildDetails],
			onClose: () => close(false),
			theme: untrack(() => ui.theme),
			locale: untrack(() => getLocale()),
			projectDownload: false
		};
		container.append(host);
		let active = true;
		let unsubscribe: (() => void) | undefined;
		void start().catch((failure: unknown) => {
			if (active) error = displayMessage(errorMessage(failure));
		});

		async function start() {
			const c = await host.getController();
			if (!active) return;
			const target = untrack(() => request);
			let artLayer = '',
				underLayer = '';
			const frameFacings = new Map<string, DirectionName>();
			const protectedReason = t('drawing.protected', {
				layer: target.under?.name ?? '',
				art: target.art.name
			});

			function load(input: HostSessionInput, at: DirectionName, occurrence: number) {
				const mapping = c.load({
					...input,
					policy: {
						preset: 'fixed-structure',
						capabilities: { paste: true },
						writable: ({ layerId }) => layerId === artLayer || protectedReason
					}
				});
				artLayer = mapping.layers[ART];
				underLayer = mapping.layers[UNDER] ?? '';
				for (const f of target.facings) frameFacings.set(mapping.frames[frameKey(f, 0)], f);
				c.setClips(
					target.facings.map((f) => ({
						key: f,
						name: displayDirection(f),
						occurrences: Array.from({ length: frames }, (_, frame) => ({
							frameId: mapping.frames[frameKey(f, frame)]
						}))
					}))
				);
				c.setActiveClip(at, occurrence);
				// An imported picture is lined up first.
				c.setTool(target.imported ? 'move' : 'pencil');
			}

			function itemArt(facing: DirectionName, data?: Uint8ClampedArray): Img {
				const { width: w, height: h } = target;
				const image = data?.length === w * h * 4 ? { w, h, data } : makeImg(w, h);
				return target.extract ? target.extract(facing, image) : image;
			}

			togglePreview = () => {
				if (busy) return;
				preview = !preview;
				c.setDisplay(
					preview
						? {
								readOnlyMessage: t('drawing.previewReadOnly'),
								render(frameId) {
									const mask = c.readDisplayCel({ frameId, layerId: artLayer });
									const image = itemArt(frameFacings.get(frameId) ?? facing, mask?.data);
									return { width: image.w, height: image.h, data: image.data };
								}
							}
						: null
				);
			};

			/** Each facing's frames in order, as the clips stand now: Undo and Redo change them too. */
			function clipFrames() {
				return new Map(
					(c.getState().clips ?? []).map(
						(clip) => [clip.key, clip.occurrences.map(({ frameId }) => frameId)] as const
					)
				);
			}

			/** The art as it stands, per facing and frame. */
			function readArt(snapshot = c.capture()) {
				const cels = new Map(
					snapshot.cels
						.filter(({ address }) => address.layerId === artLayer)
						.map((cel) => [cel.address.frameId, cel] as const)
				);
				const order = clipFrames();
				return new Map(
					target.facings.map(
						(f) =>
							[
								f,
								(order.get(f) ?? []).map((frameId) => {
									const cel = cels.get(frameId);
									return itemArt(
										f,
										cel?.width === target.width && cel.height === target.height
											? cel.data
											: undefined
									);
								})
							] as const
					)
				);
			}

			resize = (count) => {
				if (busy || count === frames) return;
				const { width, height } = target;
				const art = readArt();
				const order = clipFrames();
				const ids = c.getState().frames.map(({ id }) => id);
				const commands: Exclude<HostEditorCommand, { type: 'transaction' }>[] = [];
				// Later facings first, so each insertion index still holds for the facings before it.
				for (const f of [...target.facings].reverse()) {
					const own = order.get(f) ?? [];
					for (const frameId of own.slice(count)) commands.push({ type: 'delete-frame', frameId });
					// New frames start as copies of the last one, which is usually where the next pose begins.
					const last = art.get(f)?.at(-1);
					const at = ids.indexOf(own.at(-1) ?? '') + 1;
					for (let frame = own.length; frame < count; frame++) {
						const under = underLayer ? target.under?.image(f, frame) : undefined;
						commands.push({
							type: 'insert-frame',
							index: at + frame - own.length,
							duration: target.frameMs,
							cels: [
								...(under ? [{ layerId: underLayer, width, height, data: under.data }] : []),
								{ layerId: artLayer, width, height, ...(last ? { data: last.data } : {}) }
							],
							clipPositions: [{ clip: f, occurrence: frame }]
						});
					}
				}
				const result = c.execute({ type: 'transaction', label: t('drawing.frames'), commands });
				error = result.ok ? '' : t('drawing.error.frames');
			};

			async function save() {
				if (busy) return;
				busy = true;
				error = '';
				// A stroke made while saving would be lost when the surface closes on the result.
				host.inert = true;
				c.setSaveState({ status: 'saving' });
				try {
					const snapshot = c.capture();
					await target.save(readArt(snapshot));
					if (!active) return;
					c.acknowledgeSaved(snapshot.token);
					close(true);
				} catch (failure) {
					if (active)
						c.setSaveState({ status: 'error', message: displayMessage(errorMessage(failure)) });
				} finally {
					busy = false;
					if (active) {
						host.inert = false;
						host.focus();
					}
				}
			}

			load(session(target.art.image, frames, facing), facing, 0);
			c.setSaveControl({ label: target.saveLabel, feedback: 'button' });
			unsubscribe = c.subscribe((event) => {
				if (!active) return;
				if (event.type === 'save-requested') void save();
				else if (event.type === 'dirty') dirty = event.dirty;
				else if (event.type === 'clip' && event.key) facing = event.key as DirectionName;
				else if (event.type === 'commit') {
					if (preview) c.invalidateDisplay();
					frames = clipFrames().get(facing)?.length ?? frames;
					if (event.changes.some(({ kind }) => kind === 'pixels' || kind === 'structure'))
						edited = true;
				}
			});
			if (target.imported) host.markUnsaved();
			dirty = c.getState().dirty;
			controller = c;
			host.inert = false;
			void tick().then(() => active && host.focus());
		}

		return () => {
			active = false;
			unsubscribe?.();
			host.remove();
		};
	}
</script>

<dialog
	class="drawing-editor"
	aria-label={request.title}
	{@attach mountSurface}
	oncancel={(event) => {
		event.preventDefault();
		requestSurfaceExit();
	}}
>
	<div class="editor-mount" class:opening={!controller} {@attach mountEditor}></div>
	{#if !controller}
		<div class="editor-failure">
			<p role={error ? 'alert' : 'status'}>{error || t('imageEditor.unified.loading')}</p>
			<button class="bu-btn" type="button" onclick={() => close(false)}>{t('common.close')}</button>
		</div>
	{/if}
</dialog>

<style>
	.drawing-editor {
		position: fixed;
		inset: 0;
		box-sizing: border-box;
		width: 100%;
		height: 100%;
		height: 100dvh;
		max-width: none;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		border-radius: 0;
		overflow: hidden;
		background: var(--bu-surface);
	}
	.editor-mount,
	.editor-mount :global(pixiful-editor) {
		display: block;
		width: 100%;
		height: 100%;
	}
	.editor-mount.opening {
		visibility: hidden;
	}
	.editor-failure {
		position: absolute;
		inset: 0;
		display: grid;
		align-content: center;
		justify-items: center;
		gap: 0.75rem;
		padding: 1rem;
	}
</style>
