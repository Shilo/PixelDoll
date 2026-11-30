import {
	createPixelEditor,
	type CelAddress,
	type DocumentPoint,
	type HostCelInput,
	type ViewportInteraction
} from '@pixeldoll/editor';
import { bakedFrame, layerFrame } from '../lib/compose/compose.ts';
import { loadFixture } from '../lib/compose/fixture.ts';

const element = <T extends HTMLElement>(id: string) => document.querySelector<T>(`#${id}`)!;
const status = element<HTMLOutputElement>('status');
const view = element<HTMLSelectElement>('view');
const entry = element<HTMLSelectElement>('entry');
const jointPicker = element<HTMLSelectElement>('joint');
const first = element<HTMLInputElement>('first');
const last = element<HTMLInputElement>('last');
const jointsButton = element<HTMLButtonElement>('joints');
const saveButton = element<HTMLButtonElement>('save');
const storageKey = 'pixeldoll.unified-editor-prototype.v1';
const facing = 'east';
const referenceKey = 'standing-reference';
const encode = (bytes: Uint8ClampedArray) =>
	btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
type Joint = 'shoulder' | 'wrist';
type Points = Record<Joint, DocumentPoint>;
type SavedDemo = { pixels: Record<string, string>; drafts: Readonly<Record<string, unknown>> };

async function start() {
	if (!import.meta.env.DEV) throw new Error('This prototype only runs on the development server.');
	const project = await loadFixture(async (path) => {
		const response = await fetch(`${import.meta.env.BASE_URL}fixtures/s2/${path}`);
		if (!response.ok) throw new Error(`Could not load ${path}`);
		return new Uint8Array(await response.arrayBuffer());
	});
	const { manifest, images } = project;
	const { rig } = manifest;
	const frame = bakedFrame(manifest);
	const equipped = new Set(Object.values(manifest.presets[0].items));
	const pieces = manifest.items
		.filter((item) => equipped.has(item.id))
		.flatMap((item) =>
			item.layers.map((layer) => ({
				item,
				layer,
				key: `${item.id}/${layer.id}`,
				name: item.id === rig.baseItem ? 'Body' : `${item.name} · ${layer.id}`,
				bounds: layerFrame(rig, layer)
			}))
		)
		.sort((a, b) => a.layer.z - b.layer.z);
	const body = pieces.find(({ item }) => item.id === rig.baseItem)!;
	const sword = pieces.find(({ item }) => item.id === 'sword_steel')!;
	const clipFacings = new Map(
		rig.animations.flatMap(({ id }) => {
			const rows = body.layer.cells?.[id];
			const drawn = rig.directions.find((dir) => !dir.mirrorOf && rows?.[dir.id]?.some(Boolean));
			const source = rows?.[facing]?.some(Boolean) ? facing : drawn?.id;
			return source ? [[id, source] as const] : [];
		})
	);
	const clips = rig.animations.filter((clip) => clipFacings.has(clip.id));
	const groups = new Map(
		clips.map((clip) => [
			clip.id,
			Array.from({ length: clip.cells }, (_, cell) => `${clip.id}/${cell}`)
		])
	);
	groups.set(referenceKey, [referenceKey]);
	const duration = new Map<string, number>(
		clips.flatMap((clip) => clip.frames.map(({ cell, ms }) => [`${clip.id}/${cell}`, ms] as const))
	);
	const keys = [...groups.values()].flat();
	const cels: HostCelInput[] = [];
	const originals = new Map<string, string>();
	const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null') as SavedDemo | null;
	const baseline: Points = {
		shoulder: { x: frame.x, y: frame.y - 30 },
		wrist: { x: frame.x + 5, y: frame.y - 18 }
	};
	for (const key of keys) {
		const [clip, index] = key === referenceKey ? ['walk', '0'] : key.split('/');
		for (const piece of key === referenceKey ? [body] : pieces) {
			const source = clipFacings.get(clip);
			const hash = source && piece.layer.cells?.[clip]?.[source]?.[Number(index)];
			const image = hash ? images.get(hash) : undefined;
			if (hash === undefined) continue;
			const bytes = image?.data ?? new Uint8ClampedArray(piece.bounds.w * piece.bounds.h * 4);
			const address = `${key}/${piece.key}`;
			originals.set(address, encode(bytes));
			const restored = saved?.pixels[address];
			cels.push({
				layer: piece.key,
				frame: key,
				x: frame.x - piece.bounds.x,
				y: frame.y - piece.bounds.y,
				width: piece.bounds.w,
				height: piece.bounds.h,
				data: restored
					? Uint8ClampedArray.from(atob(restored), (b) => b.charCodeAt(0))
					: image?.data
			});
		}
	}
	const editable = new Set(originals.keys());
	const editor = await createPixelEditor(element('editor'), {
		chrome: 'full',
		projectDownload: false
	});
	const controller = await editor.getController();
	const frameKeys = new Map<string, string>();
	const layerKeys = new Map<string, string>();
	const mapping = controller.load({
		title: 'Adventurer',
		width: frame.w,
		height: frame.h,
		layers: pieces.map(({ key, name }) => ({ key, name })),
		frames: keys.map((key) => ({ key, duration: duration.get(key) })),
		cels,
		drafts: saved?.drafts,
		target: { layer: sword.key, frame: 'walk/2' },
		policy: {
			preset: 'fixed-structure',
			capabilities: { layerProperties: false, palette: false, paste: false },
			tools: ['pencil', 'eraser', 'picker', 'move', 'hand'],
			writable: (target) => {
				const { frameKey, layerKey } = addressKeys(target);
				return frameKey !== referenceKey && editable.has(`${frameKey}/${layerKey}`);
			},
			moveGroup: (target) => {
				const { frameKey, layerKey, group } = addressKeys(target);
				const item = pieces.find(({ key }) => key === layerKey)?.item;
				const frames = groups.get(group) ?? [];
				const from = Number(first.value);
				const through = Number(last.value);
				const selection =
					first.value && last.value
						? frames.slice(Math.min(from, through) - 1, Math.max(from, through))
						: [frameKey];
				return [...new Set([...selection, frameKey])].flatMap((key) =>
					pieces
						.filter((piece) => piece.item === item && editable.has(`${key}/${piece.key}`))
						.map((piece) => ({ frameId: mapping.frames[key], layerId: mapping.layers[piece.key] }))
				);
			}
		}
	});
	for (const [key, id] of Object.entries(mapping.frames)) frameKeys.set(id, key);
	for (const [key, id] of Object.entries(mapping.layers)) layerKeys.set(id, key);
	function addressKeys({ frameId, layerId }: CelAddress) {
		const frameKey = frameKeys.get(frameId) ?? '';
		return { frameKey, layerKey: layerKeys.get(layerId) ?? '', group: frameKey.split('/')[0] };
	}
	const names = new Map<string, string>(
		clips.map((clip) => {
			const source = clipFacings.get(clip.id)!;
			return [
				clip.id,
				`${clip.name ?? clip.id} · ${source[0].toUpperCase()}${source.slice(1)}`
			] as const;
		})
	);
	names.set(referenceKey, 'Standing reference');
	for (const [key, name] of names) view.add(new Option(name, key));
	// The filmstrip still follows document order. These controls only jump the active target.
	let previousGroup = '';
	let drag: { frameKey: string; points: Points } | undefined;
	const points = (key: string): Points =>
		(controller.getDraft(`joints/${key}`) as Points | undefined) ?? baseline;
	function adjust(key: string, value: Points) {
		const result = controller.execute({
			type: 'draft',
			set: { [`joints/${key}`]: value },
			label: 'Adjust joint'
		});
		if (!result.ok) status.value = result.reason.message;
	}
	const interaction: ViewportInteraction = {
		label: 'Joints',
		cursor: 'crosshair',
		begin(sample, context) {
			const { frameKey } = addressKeys(context.target);
			const before = points(frameKey);
			const joint = (Object.keys(before) as Joint[]).find((key) => {
				const p = context.documentToClient(before[key]);
				return Math.hypot(p.x - sample.client.x, p.y - sample.client.y) <= 14;
			});
			if (!joint) return;
			jointPicker.value = joint;
			const moved = (p: DocumentPoint): Points => ({ ...before, [joint]: { x: p.x, y: p.y } });
			return {
				update(samples) {
					const current = samples.at(-1);
					if (!current) return;
					drag = { frameKey, points: moved(current.document) };
					controller.invalidateOverlays();
				},
				commit(current) {
					drag = undefined;
					adjust(frameKey, moved(current.document));
					controller.invalidateOverlays();
				},
				cancel() {
					drag = undefined;
					controller.invalidateOverlays();
				}
			};
		},
		keydown(event, context) {
			const steps: Record<string, readonly [number, number]> = {
				ArrowUp: [0, -1],
				ArrowDown: [0, 1],
				ArrowLeft: [-1, 0],
				ArrowRight: [1, 0]
			};
			const step = steps[event.key];
			if (!step) return false;
			const { frameKey } = addressKeys(context.target);
			const before = points(frameKey);
			const key = jointPicker.value as Joint;
			adjust(frameKey, {
				...before,
				[key]: { x: before[key].x + step[0], y: before[key].y + step[1] }
			});
			return true;
		}
	};
	controller.addOverlay({
		render({ ctx, target, documentToCanvas, dpr }) {
			if (!controller.getState().hostTool) return;
			const { frameKey } = addressKeys(target);
			const p = drag?.frameKey === frameKey ? drag.points : points(frameKey);
			const a = documentToCanvas(p.shoulder),
				b = documentToCanvas(p.wrist);
			ctx.strokeStyle = '#fff';
			ctx.lineWidth = 2 * dpr;
			ctx.beginPath();
			ctx.moveTo(a.x, a.y);
			ctx.lineTo(b.x, b.y);
			ctx.stroke();
			for (const point of [a, b]) {
				ctx.beginPath();
				ctx.arc(point.x, point.y, 4 * dpr, 0, Math.PI * 2);
				ctx.fillStyle = '#111';
				ctx.fill();
				ctx.stroke();
			}
		}
	});
	function sync() {
		const state = controller.getState();
		const { frameKey, layerKey, group } = addressKeys(state.target);
		view.value = group;
		if (previousGroup !== group) {
			first.value = '';
			last.value = '';
			first.max = last.max = String(groups.get(group)?.length ?? 1);
			previousGroup = group;
		}
		first.disabled = last.disabled = group === referenceKey;
		jointsButton.setAttribute('aria-pressed', String(!!state.hostTool));
		jointPicker.disabled = !state.hostTool;
		const edit =
			frameKey === referenceKey
				? 'Standing reference'
				: `${names.get(group)} · frame ${Number(frameKey.split('/')[1]) + 1}`;
		status.value = [
			edit,
			pieces.find(({ key }) => key === layerKey)?.name,
			state.hostTool ?? state.tool,
			state.undoLabel && `Undo ${state.undoLabel}`
		]
			.filter(Boolean)
			.join(' · ');
	}
	function save() {
		try {
			const snapshot = controller.capture();
			const pixels: Record<string, string> = {};
			for (const cel of snapshot.cels) {
				const address = `${cel.frameKey}/${cel.layerKey}`;
				const encoded = encode(cel.data);
				if (originals.get(address) !== encoded) pixels[address] = encoded;
			}
			sessionStorage.setItem(storageKey, JSON.stringify({ pixels, drafts: snapshot.drafts }));
			controller.acknowledgeSaved(snapshot.token);
			status.value = `Demo draft saved · ${Object.keys(pixels).length} changed cels`;
		} catch (error) {
			status.value = error instanceof Error ? error.message : String(error);
		}
	}
	controller.subscribe((event) => {
		if (event.type === 'save-requested') save();
		else if (event.type === 'target' || event.type === 'tool' || event.type === 'commit') sync();
	});
	view.addEventListener('change', () => {
		controller.pause();
		const target = controller.getState().target;
		const layer = view.value === referenceKey ? body.key : addressKeys(target).layerKey;
		controller.setTarget({
			frameId: mapping.frames[groups.get(view.value)![0]],
			layerId: mapping.layers[layer]
		});
	});
	entry.addEventListener('change', () => {
		if (entry.value === 'joints') controller.setInteraction(interaction);
		else controller.setTool(entry.value === 'move' ? 'move' : 'pencil');
	});
	jointsButton.addEventListener('click', () =>
		controller.setInteraction(controller.getState().hostTool ? null : interaction)
	);
	saveButton.addEventListener('click', save);
	sync();
}

void start().catch((error: unknown) => {
	status.value = error instanceof Error ? error.message : String(error);
});
