import type { HostSessionMapping, SourceCelCopy } from 'pixiful';
import { expect, test } from 'vitest';
import {
	projectUnifiedEditor,
	type UnifiedEditorIntent,
	type UnifiedMoveRange
} from '../../src/lib/frames/unified-projection.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { flipH } from '../../src/lib/rig/mirror.ts';
import { cellHash, DEFAULT_MOVE } from '../../src/lib/rig/rig.ts';
import { equipmentFixture } from './equipment-fixture.ts';

test('projects native source cells, occurrence ranges, live mirrors and accepted save baselines', async () => {
	const project = await equipmentFixture();
	const { manifest, images } = project;
	const { rig } = manifest;
	const [body, hat] = manifest.items;
	const bodyHash = body.layers[0].cells!.rest.south![0]!;
	const pad = makeImg(68, 64);
	const line = (x: number) => (18 * pad.w + x) * 4;
	pad.data.set([120, 120, 120, 255], line(20));
	for (let i = 0; i < 12; i++) pad.data.set([i, i, i, 255], line(i));
	pad.data.set([208, 65, 35, 255], line(12));
	pad.data.set([248, 229, 190, 255], line(13));
	const hatHash = await cellHash(pad);
	images.set(hatHash, pad);
	hat.layers = [
		{
			...hat.layers[0],
			cell: { w: pad.w, h: pad.h },
			pivot: { x: 34, y: 56 },
			cells: { walk: { east: [hatHash, hatHash] } }
		},
		{ id: 'bg', role: 'bg', z: 5, cells: { walk: { east: [null, null] } } }
	];
	hat.coverage = ['walk/east/0', 'walk/east/1'];
	manifest.items.push({ ...structuredClone(hat), id: 'other-hat', name: 'Other hat' });
	manifest.slots[1].zOverrides = [{ layer: 'fg', anim: 'walk', cell: 1, z: 8 }];
	body.layers[0].cells = { walk: { east: [bodyHash, bodyHash] } };
	rig.directions = [{ id: 'east' }, { id: 'west', mirrorOf: 'east' }];
	rig.animations = [
		{
			id: 'walk',
			cells: 2,
			frames: [
				{ cell: 0, ms: 70 },
				{ cell: 1, ms: 12_000 },
				{ cell: 0, ms: 5 }
			],
			loop: true
		}
	];
	rig.rest = { east: { image: bodyHash, keypoints: [] } };
	const intent: UnifiedEditorIntent = {
		projectId: 'rig-projection',
		itemId: 'hat',
		clip: 'walk',
		facing: 'west',
		occurrence: 2,
		tool: 'move'
	};

	const projection = projectUnifiedEditor(project, intent);
	expect(projection.initial.facing).toBe('west');
	expect(() =>
		projectUnifiedEditor(project, {
			...intent,
			source: { facing: 'east', cell: 1 }
		})
	).toThrow();
	expect(projection.bounds).toEqual({ w: 68, h: 64, x: 34, y: 56 });
	expect(projection.session.frames).toHaveLength(3);
	// A layer drawn on both sides of the body (z 8 in walk frame 1) has a row per side, each named by its side.
	expect(
		projection.session.layers.filter(({ name }) => name?.startsWith('Other hat · main'))
	).toEqual([
		expect.objectContaining({ name: 'Other hat · main · behind', visible: false }),
		expect.objectContaining({ name: 'Other hat · main · front', visible: false })
	]);
	expect(() =>
		projectUnifiedEditor(project, intent, { maxBytes: projection.memory.estimatedPeakBytes - 1 })
	).toThrow();
	const mapping: HostSessionMapping = {
		sessionId: 'test',
		frames: Object.fromEntries(projection.session.frames.map(({ key }, i) => [key, `f${i}`])),
		layers: Object.fromEntries(projection.session.layers.map(({ key }, i) => [key, `l${i}`]))
	};
	const east = projection.contexts.find((c) => !c.standing && c.facing === 'east')!;
	const west = projection.initial;
	const standing = projection.contexts.find((c) => c.standing && c.facing === 'east')!;
	expect(standing.clip).toBe(DEFAULT_MOVE);
	let range: UnifiedMoveRange | undefined;
	const bound = projection.bind(mapping, () => range);
	const main = bound.target(east, 0)!;
	const swatches = projection.session.palette!;
	expect(swatches.slice(0, 5)).toEqual(expect.arrayContaining(['#d04123', '#f8e5be']));
	expect(new Set(swatches).size).toBe(swatches.length);
	expect(swatches).toContain('#080808');
	const second = bound.target(east, 1)!;
	const standingBody = bound.target(standing, 0, 'base')!;
	expect(bound.target(west, intent.occurrence)).toEqual(main);
	expect(bound.clips.find(({ key }) => key === east.key)?.occurrences).toEqual([
		{ frameId: main.frameId, duration: 70 },
		{ frameId: second.frameId, duration: 12_000 },
		{ frameId: main.frameId, duration: 5 }
	]);
	expect(bound.clips.some(({ key }) => key === standing.key)).toBe(false);
	expect(projection.session.policy?.writable?.(standingBody)).toBe(false);
	const depth = (layerId: string) =>
		projection.session.layers.findIndex(({ key }) => mapping.layers[key] === layerId);
	const bodyRow = bound.target(east, 0, 'base')!;
	expect(depth(second.layerId)).toBeLessThan(depth(bodyRow.layerId));
	expect(depth(main.layerId)).toBeGreaterThan(depth(bodyRow.layerId));
	expect(bound.locate({ ...main, frameId: second.frameId })).toMatchObject({
		itemId: 'hat',
		layerId: 'main',
		hasCel: false
	});
	expect(bound.locate(second)).toMatchObject({
		itemId: 'hat',
		layerId: 'main',
		cell: 1,
		facing: 'east'
	});

	range = { contextKey: east.key, occurrence: 2, start: 0, end: 1 };
	expect(bound.movePlan(main)).toBeUndefined();
	range.end = 2;
	const batch = projection.session.policy?.moveGroup?.(main);
	expect(batch).toHaveLength(4);
	expect(new Set(batch?.map((a) => a.frameId)).size).toBe(2);
	const proposal = {
		label: 'Move',
		origin: 'user' as const,
		changes: [{ ...second, kind: 'pixels' as const, rect: { x: 0, y: 0, w: pad.w, h: pad.h } }],
		readProposed: () => ({ x: 0, y: 0, width: pad.w, height: pad.h, data: pad.data })
	};
	expect(projection.session.policy?.preflight?.(proposal)).toBeUndefined();
	const newColor = new Uint8ClampedArray(pad.data);
	newColor.set([1, 254, 2, 180]);
	expect(
		projection.session.policy?.preflight?.({
			...proposal,
			label: 'Paste',
			readProposed: () => ({ ...proposal.readProposed(), data: newColor })
		})
	).toBeUndefined();
	range.end = 1;
	projection.session.policy?.moveGroup?.(main);
	expect(projection.session.policy?.preflight?.(proposal)).toBe(false);

	const copies = projection.session.cels!.map((cel): SourceCelCopy => {
		const address = { frameId: mapping.frames[cel.frame], layerId: mapping.layers[cel.layer] };
		return {
			address,
			frameKey: cel.frame,
			layerKey: cel.layer,
			width: cel.width,
			height: cel.height,
			x: cel.x ?? 0,
			y: cel.y ?? 0,
			data: cel.data
				? new Uint8ClampedArray(cel.data)
				: new Uint8ClampedArray(cel.width * cel.height * 4),
			status: cel.data ? 'content' : 'unallocated',
			writable: projection.session.policy?.writable?.(address) === true
		};
	});
	const read = ({ frameId, layerId }: SourceCelCopy['address']) =>
		copies.find((cel) => cel.address.frameId === frameId && cel.address.layerId === layerId);
	const flipped = bound.display(west, read)!;
	expect(flipped.editable?.(main)).toEqual({ reflectX: { x: 0, width: 68 } });
	expect(flipped.editable?.(bodyRow)).toEqual({ reflectX: { x: 2, width: 64 } });
	expect(bound.movePlan(main, { contextKey: west.key, occurrence: 2, start: 0, end: 2 })).toEqual(
		batch
	);
	expect(flipped.render(main.frameId).data[line(47) + 3]).toBe(255);
	const current = read(main)!;
	current.data.fill(0, line(20), line(20) + 4);
	current.data.set([120, 120, 120, 255], line(21));
	expect(flipped.render(main.frameId).data[line(46) + 3]).toBe(255);
	expect(flipped.render(main.frameId).data[line(47) + 3]).toBe(0);
	const edits = bound.readEdits([main], read);
	expect(edits).toHaveLength(1);
	expect(edits[0]).toMatchObject({ itemId: 'hat', clip: 'walk', facing: 'east', cell: 0 });
	expect(edits[0].pieces.get('bg')?.data.some(Boolean)).toBe(false);
	expect(bound.edits(copies)).toEqual(edits);
	expect(read(second)?.data[line(20) + 3]).toBe(255);
	expect(pad.data[line(20) + 3]).toBe(255);
	const other = bound.target(west, 0, 'other-hat')!;
	const otherPixels = read(other)!;
	otherPixels.data.set([208, 65, 35, 255], line(22));
	const withBothHats = bound.display(west, read, () => [
		{ id: main.layerId, visible: true, opacity: 1 },
		{ id: other.layerId, visible: true, opacity: 1 }
	])!;
	expect([...withBothHats.render(main.frameId).data.slice(line(45), line(45) + 4)]).toEqual([
		208, 65, 35, 255
	]);
	body.hides = ['head'];
	expect(withBothHats.render(main.frameId).data[line(45) + 3]).toBe(0);
	const outfitPreview = projectUnifiedEditor(project, {
		...intent,
		outfit: { items: { head: 'hat' }, revealSlot: 'head' }
	});
	const renderedOutfit = outfitPreview
		.bind(mapping)
		.display(outfitPreview.initial, () => undefined)!;
	expect([...renderedOutfit.render(main.frameId).data.slice(line(47), line(47) + 4)]).toEqual([
		120, 120, 120, 255
	]);
	expect(body.hides).toEqual(['head']);
	delete body.hides;
	otherPixels.data.set(pad.data);

	const restored = projectUnifiedEditor(project, intent, { restored: edits });
	expect(
		restored.session.cels?.find(
			({ frame, layer }) =>
				frame === restored.session.target?.frame && layer === restored.session.target.layer
		)?.data?.[line(21) + 3]
	).toBe(255);

	const editedHat = edits[0].pieces.get('main')!;
	const editedHash = await cellHash(editedHat);
	const accepted = { manifest: structuredClone(manifest), images: new Map(images) };
	accepted.images.set(editedHash, { ...editedHat, data: editedHat.data.slice() });
	accepted.manifest.items.find(({ id }) => id === 'hat')!.layers[0].cells!.walk.east![0] =
		editedHash;
	expect(bound.edits(copies, accepted)).toEqual([]);
	current.data.set(pad.data);
	const undo = bound.readEdits([main], read, accepted);
	expect(undo).toHaveLength(1);
	expect(undo[0].pieces.get('main')?.data).toEqual(pad.data);
});

test.each(['east', 'west'] as const)(
	'edits linked and separate artwork when %s is the drawn source',
	async (source) => {
		const linked = source === 'east' ? 'west' : 'east';
		const project = await equipmentFixture();
		const { rig, items } = project.manifest;
		const [body, hat] = items;
		const bodyLayer = body.layers[0];
		const hatLayer = hat.layers[0];
		const bodyHash = bodyLayer.cells!.rest.south![0]!;
		const hatHash = hatLayer.cells!.rest.south![0]!;
		const flip = flipH(project.images.get(hatHash)!);
		const baked = await cellHash(flip);
		project.images.set(baked, flip);
		rig.directions = [{ id: source }, { id: linked, mirrorOf: source }];
		rig.animations[0] = {
			id: 'walk',
			cells: 2,
			frames: [
				{ cell: 0, ms: 100 },
				{ cell: 1, ms: 100 }
			],
			loop: true
		};
		bodyLayer.cells = { walk: { [source]: [bodyHash, bodyHash] } };
		hatLayer.cells = { walk: { [source]: [hatHash, hatHash], [linked]: [baked, hatHash] } };
		hat.coverage = [`walk/${source}/0`, `walk/${source}/1`];
		const projection = projectUnifiedEditor(project, {
			projectId: 'rig-projection',
			itemId: hat.id,
			clip: 'walk',
			facing: linked,
			occurrence: 0,
			tool: 'pencil'
		});
		const bound = projection.bind({
			sessionId: 'test',
			frames: Object.fromEntries(projection.session.frames.map(({ key }, i) => [key, `f${i}`])),
			layers: Object.fromEntries(projection.session.layers.map(({ key }, i) => [key, `l${i}`]))
		});
		const context = projection.initial;
		const original = projection.contexts.find(({ facing }) => facing === source)!;
		const exact = bound.target(context, 0)!;
		const independent = bound.target(context, 1)!;
		const display = bound.display(context, () => undefined)!;
		expect(exact).toEqual(bound.target(original, 0));
		expect(display.editable?.(exact)).toEqual({ reflectX: { x: 0, width: 64 } });
		expect(independent).not.toEqual(bound.target(original, 1));
		expect(display.editable?.(independent)).toEqual({ reflectX: { x: 0, width: 64 } });
		expect(bound.locate(independent)).toMatchObject({ facing: linked, cell: 1, writable: true });
		expect(
			bound.movePlan(exact, { contextKey: context.key, occurrence: 0, start: 0, end: 1 })
		).toEqual([exact, independent]);
	}
);

test('targets the equipment layer on a frame without equipment artwork and denies writes', async () => {
	const project = await equipmentFixture();
	const {
		rig,
		items: [body, hat]
	} = project.manifest;
	const row = body.layers[0].cells!.rest.south!;
	body.layers[0].cells!.rest.south = [row[0], row[0]];
	rig.animations[0].cells = 2;
	rig.animations[0].frames.push({ cell: 1, ms: 100 });
	const projection = projectUnifiedEditor(project, {
		projectId: 'rig-projection',
		itemId: hat.id,
		clip: 'rest',
		facing: 'south',
		occurrence: 0,
		tool: 'move'
	});
	const mapping: HostSessionMapping = {
		sessionId: 'test',
		frames: Object.fromEntries(projection.session.frames.map(({ key }, i) => [key, `f${i}`])),
		layers: Object.fromEntries(projection.session.layers.map(({ key }, i) => [key, `l${i}`]))
	};
	const bound = projection.bind(mapping);
	const covered = bound.target(projection.initial, 0)!;
	const missing = bound.target(projection.initial, 1)!;
	const bodyTarget = bound.target(projection.initial, 1, body.id)!;
	expect(missing).toEqual({ frameId: bodyTarget.frameId, layerId: covered.layerId });
	expect(bound.locate(missing)).toMatchObject({
		itemId: hat.id,
		layerId: 'main',
		cell: 1,
		hasCel: false,
		writable: false
	});
	expect(projection.session.policy?.writable?.(missing)).toBe(false);
	expect(projection.session.policy?.moveGroup?.(missing)).toEqual([]);
});

test('names the depth rows of a stowed look apart: over the body from behind, under it elsewhere', async () => {
	const { manifest, images } = await equipmentFixture();
	const [body, hat] = manifest.items;
	const bodyHash = body.layers[0].cells!.rest.south![0]!;
	const look = makeImg(64, 64);
	look.data.set([200, 10, 10, 255], (30 * 64 + 30) * 4);
	const lookHash = await cellHash(look);
	images.set(lookHash, look);
	manifest.rig.directions = [{ id: 'south' }, { id: 'north' }];
	body.layers[0].cells!.rest.north = [bodyHash];
	hat.stow = {
		target: 'back',
		layer: {
			id: 'stow',
			role: 'stow_back',
			z: 0,
			cells: { rest: { south: [lookHash], north: [lookHash] } }
		},
		provenance: []
	};
	const { session } = projectUnifiedEditor(
		{ manifest, images },
		{
			projectId: 'rig-stow-rows',
			itemId: 'hat',
			clip: 'rest',
			facing: 'south',
			occurrence: 0,
			tool: 'pencil',
			layerId: 'stow'
		},
		{
			layerName: (item, layer, depth) =>
				[item.name, layer.id === 'stow' ? 'Stowed look' : layer.id, depth]
					.filter(Boolean)
					.join(' · ')
		}
	);
	// One row per depth the look draws at (the editor's layer order is global), never two rows with one name.
	const names = session.layers.map(({ name }) => name);
	expect(new Set(names).size).toBe(names.length);
	expect(names.filter((name) => name?.includes('Stowed look'))).toEqual([
		'hat · Stowed look · behind',
		'hat · Stowed look · front'
	]);
});
