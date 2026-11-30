<script lang="ts">
	import { definePixelEditor, type CelAddress, type HostEditorController } from '@pixeldoll/editor';
	import { untrack } from 'svelte';
	import { formatNumber, t } from 'svelte-whisper';
	import { makeImg, type Img } from '../lib/image/png.ts';
	import { cellImg, composeCell, rigFrame } from '../lib/compose/compose.ts';
	import { openEquipmentFrame, prepareEquipmentFrame } from '../lib/frames/save.ts';
	import type { FrameEditorIntent } from '../lib/frames/editor.ts';
	import { recolor } from '../lib/dress/dress.ts';
	import { flipH } from '../lib/rig/mirror.ts';
	import type { Sha256 } from '../lib/rig/rig.ts';
	import { displayError } from '../lib/i18n.ts';
	import { displayDirection } from './displayDirection.ts';
	import { displayMove } from './displayMove.ts';
	import { doc, replaceFrames, ui } from './state.svelte.ts';
	import Sheet from './Sheet.svelte';

	let { intent, close }: { intent: FrameEditorIntent; close: () => void } = $props();
	let session = $state.raw<Awaited<ReturnType<typeof openEquipmentFrame>>>();
	let loading = $state(true);
	let ready = $state(false);
	let saving = $state(false);
	let asWorn = $state(false);
	let dirty = $state(false);
	let undoable = $state(false);
	let redoable = $state(false);
	let problem = $state<unknown>();
	let notice = $state('');
	let tool = $state<'move' | 'pencil' | 'eraser'>('move');
	let part = $state('');
	let color = $state('');
	let shades = $state<string[]>([]);
	let controller: HostEditorController;
	let addresses = $state.raw(new Map<string, CelAddress>());
	let element: InstanceType<ReturnType<typeof definePixelEditor>>;
	let holding = false;
	const tools = ['move', 'pencil', 'eraser'] as const;

	function updateHistory() {
		const state = controller.getState();
		dirty = state.dirty;
		undoable = state.canUndo;
		redoable = state.canRedo;
	}

	function mount(container: HTMLDivElement) {
		const projectId = untrack(() => doc.id);
		const target = untrack(() => ({ ...intent }));
		const Editor = definePixelEditor();
		const editor = new Editor();
		editor.options = { chrome: 'none', theme: untrack(() => ui.theme) };
		editor.style.cssText = 'display:block;width:100%;height:100%';
		container.append(editor);
		const begin = () => (holding = true);
		container.addEventListener('pointerdown', begin);
		let active = true;
		let unsubscribe: (() => void) | undefined;
		void (async () => {
			try {
				const [opened, c] = await Promise.all([
					openEquipmentFrame(projectId, target),
					editor.getController()
				]);
				if (!active) return;
				const { project, frame } = opened;
				const { rig } = project.manifest;
				const body = project.manifest.items.find((item) => item.id === rig.baseItem);
				const artwork =
					body && cellImg(project, body.layers[0], frame.clip.id, frame.source.id, frame.cell);
				const reference = rigFrame(rig);
				const parts = frame.parts.map((p) => ({
					layer: `part/${p.id}`,
					frame: 'target',
					x: p.x,
					y: p.y,
					width: p.image.w,
					height: p.image.h,
					data: p.image.data
				}));
				const palette = new Set<string>();
				for (const { image } of frame.parts) {
					for (let i = 0; i < image.data.length; i += 4)
						if (image.data[i + 3]) palette.add(shade(image.data, i));
				}
				const first = frame.parts[0].id;
				const mapping = c.load({
					width: frame.bounds.w,
					height: frame.bounds.h,
					layers: [
						{ key: 'context', name: t('fixFrames.body') },
						...frame.parts.map((p) => ({ key: `part/${p.id}`, name: p.id }))
					],
					frames: [{ key: 'target' }],
					cels: artwork
						? [
								{
									layer: 'context',
									frame: 'target',
									x: frame.bounds.x - reference.x,
									y: frame.bounds.y - reference.y,
									width: artwork.w,
									height: artwork.h,
									data: artwork.data
								},
								...parts
							]
						: parts,
					target: { layer: `part/${first}`, frame: 'target' },
					policy: {
						preset: 'fixed-structure',
						capabilities: { palette: false, layerProperties: false, paste: false },
						tools,
						writable: (a) =>
							[...addresses.values()].some(
								({ layerId, frameId }) => a.layerId === layerId && a.frameId === frameId
							),
						moveGroup: () => [...addresses.values()],
						preflight: (proposal) => {
							for (const change of proposal.changes)
								if (change.kind === 'pixels') {
									const pixels = proposal.readProposed(change)?.data;
									if (pixels)
										for (let i = 0; i < pixels.length; i += 4)
											if (pixels[i + 3] && !palette.has(shade(pixels, i)))
												return t('frameEditor.colorRefused');
								}
							return true;
						}
					}
				});
				addresses = new Map(
					frame.parts.map((p) => [
						p.id,
						{ layerId: mapping.layers[`part/${p.id}`], frameId: mapping.frames.target }
					])
				);
				element = editor;
				controller = c;
				session = opened;
				part = first;
				shades = [...palette].sort();
				color = shades[0] ?? '';
				if (color) editor.setColor(color);
				c.setTool('move');
				c.fit();
				unsubscribe = c.subscribe((event) => {
					if (event.type === 'save-requested') void save();
					if (event.type === 'commit' || event.type === 'dirty') updateHistory();
					if (event.type === 'tool') {
						const next = event.tool;
						if (next === 'move' || next === 'pencil' || next === 'eraser') tool = next;
					}
					if (event.type === 'refused') notice = event.reason.message;
				});
				ready = true;
			} catch (error) {
				if (active) problem = error;
			} finally {
				if (active) loading = false;
			}
		})();
		return () => {
			active = false;
			unsubscribe?.();
			container.removeEventListener('pointerdown', begin);
			editor.remove();
		};
	}

	function shade(data: Uint8ClampedArray, i: number) {
		return (
			'#' + [data[i], data[i + 1], data[i + 2]].map((n) => n.toString(16).padStart(2, '0')).join('')
		);
	}

	function chooseTool(next: typeof tool) {
		notice = '';
		controller.setTool(next);
		tool = next;
	}

	function nudge(dx: number, dy: number) {
		notice = '';
		controller.execute({ type: 'translate', cels: [...addresses.values()], dx, dy });
	}

	function toggleOutfit() {
		if (!session) return;
		if (asWorn) {
			controller.setDisplay(null);
			asWorn = false;
			return;
		}
		const { frame, project } = session;
		const look = $state.snapshot(doc.variants);
		const outfit = { ...doc.items, [frame.item.slot]: frame.item.id };
		controller.setDisplay({
			readOnlyMessage: t('frameEditor.source'),
			render() {
				const images = new Map(project.images);
				const layers = frame.item.layers.map((layer) => {
					const cel = controller.readCel(addresses.get(layer.id)!)!;
					const image = { w: cel.width, h: cel.height, data: cel.data };
					const sourceHash = `sha256:editor/source/${layer.id}` as Sha256;
					const rows = { ...layer.cells?.[frame.clip.id] };
					const source = [...(rows[frame.source.id] ?? [])];
					source[frame.cell] = sourceHash;
					rows[frame.source.id] = source;
					images.set(sourceHash, image);
					if (frame.facing.id !== frame.source.id && rows[frame.facing.id]) {
						const mirrorHash = `sha256:editor/mirror/${layer.id}` as Sha256;
						const mirror = [...rows[frame.facing.id]!];
						mirror[frame.cell] = mirrorHash;
						rows[frame.facing.id] = mirror;
						images.set(mirrorHash, flipH(image));
					}
					return { ...layer, cells: { ...layer.cells, [frame.clip.id]: rows } };
				});
				const manifest = {
					...project.manifest,
					items: project.manifest.items.map((item) =>
						item.id === frame.item.id ? { ...item, layers } : item
					)
				};
				const shown = composeCell(
					recolor({ manifest, images }, look),
					outfit,
					frame.clip.id,
					frame.facing.id,
					frame.cell,
					frame.bounds
				);
				return { width: shown.w, height: shown.h, data: shown.data };
			}
		});
		asWorn = true;
	}
	async function save() {
		if (!ready || !session || saving) return;
		if (holding) {
			notice = t('frameEditor.release');
			return;
		}
		if (!controller.getState().dirty) return;
		saving = true;
		problem = undefined;
		notice = '';
		try {
			const snapshot = controller.capture();
			const pixels = new Map<string, Img>();
			for (const [id, address] of addresses) {
				const cel = snapshot.cels.find(
					(candidate) => candidate.address.layerId === address.layerId
				);
				if (!cel) throw new Error(t('frameEditor.unavailable'));
				const image = makeImg(cel.width, cel.height);
				image.data.set(cel.data);
				pixels.set(id, image);
			}
			const prepared = await prepareEquipmentFrame(session, pixels);
			if (prepared.plan.changed.length) await replaceFrames(prepared, session.frame.item.name);
			controller.acknowledgeSaved(snapshot.token);
			close();
		} catch (error) {
			problem = error;
		} finally {
			saving = false;
		}
	}
</script>

<svelte:window
	onpointerup={() => (holding = false)}
	onpointercancel={() => (holding = false)}
	onblur={() => (holding = false)}
/>

<Sheet title={t('frameEditor.title')} wide overlay {dirty} locked={saving} onclose={close}>
	{#if loading}<p role="status">{t('frameEditor.loading')}</p>{/if}
	{#if session}
		{@const frame = session.frame}
		<p>
			{frame.item.name} · {displayMove(frame.clip.id, [frame.clip])} · {t('fixFrames.frameLabel', {
				dir: displayDirection(frame.source.id),
				n: formatNumber(frame.cell + 1)
			})}
		</p>
		{#if frame.facing.id !== frame.source.id}<p class="muted">
				{t('fixFrames.notes.mirrored', {
					dir: displayDirection(frame.facing.id),
					of: displayDirection(frame.source.id)
				})}
			</p>{/if}
	{/if}
	<div
		{@attach mount}
		class="editor"
		hidden={!loading && !ready}
		inert={!ready || saving}
		style:visibility={ready ? 'visible' : 'hidden'}
	></div>
	{#if ready}
		<button class="bu-action btn" type="button" disabled={saving} onclick={toggleOutfit}>
			{t(asWorn ? 'frameEditor.source' : 'frameEditor.outfit')}
		</button>
	{/if}
	{#if ready && !asWorn}
		<div class="tools">
			{#each tools as id (id)}
				<button
					type="button"
					class="bu-action btn"
					aria-pressed={tool === id}
					disabled={saving || (id === 'pencil' && !shades.length)}
					onclick={() => chooseTool(id)}
				>
					{t(
						id === 'move'
							? 'frameEditor.move'
							: id === 'pencil'
								? 'frameEditor.pencil'
								: 'frameEditor.eraser'
					)}
				</button>
			{/each}
			{#if addresses.size > 1 && tool !== 'move'}
				<select
					class="bu-input input"
					aria-label={t('fixFrames.target')}
					bind:value={part}
					onchange={() => controller.setTarget(addresses.get(part)!)}
				>
					{#each [...addresses.keys()] as id (id)}<option value={id}>{id}</option>{/each}
				</select>
			{/if}
			{#if tool === 'pencil' && shades.length}
				<select
					class="bu-input input"
					aria-label={t('frameEditor.color')}
					bind:value={color}
					onchange={() => element.setColor(color)}
				>
					{#each shades as hex (hex)}<option value={hex}>{hex}</option>{/each}
				</select>
			{/if}
		</div>
		{#if tool === 'move'}
			<div class="tools">
				{#each [[-1, 0, 'left'], [1, 0, 'right'], [0, -1, 'up'], [0, 1, 'down']] as [x, y, dir] (dir)}
					<button
						type="button"
						class="bu-action btn"
						disabled={saving}
						onclick={() => nudge(Number(x), Number(y))}
					>
						{t(
							dir === 'left'
								? 'frameEditor.left'
								: dir === 'right'
									? 'frameEditor.right'
									: dir === 'up'
										? 'frameEditor.up'
										: 'frameEditor.down'
						)}
					</button>
				{/each}
			</div>
		{/if}
		<div class="tools">
			<button
				class="bu-action btn"
				type="button"
				disabled={!undoable || saving}
				onclick={() => controller.undo()}>{t('common.undo')}</button
			>
			<button
				class="bu-action btn"
				type="button"
				disabled={!redoable || saving}
				onclick={() => controller.redo()}>{t('common.redo')}</button
			>
		</div>
	{/if}
	{#if notice}<p role="status">{notice}</p>{/if}
	{#if problem}<p class="bu-notice" data-tone="danger" role="alert">{displayError(problem)}</p>{/if}
	{#snippet footer()}
		<button
			class="bu-action btn primary"
			data-variant="primary"
			type="button"
			disabled={!ready || !dirty || saving}
			onclick={save}>{t(saving ? 'frameEditor.saving' : 'frameEditor.save')}</button
		>
	{/snippet}
</Sheet>

<style>
	.editor {
		width: 100%;
		height: clamp(12rem, 48dvh, 30rem);
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		margin-block: 0.45rem;
	}
</style>
