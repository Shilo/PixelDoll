import { expect, test } from 'vitest';
import { cellImg } from '../../src/lib/compose/compose.ts';
import { translate } from '../../src/lib/items/items.ts';
import { relocateItem } from '../../src/lib/items/relocate.ts';
import { requireSlot } from '../../src/lib/items/slots.ts';
import {
	addStandingDirectionFit,
	configureDirections,
	fitStandingDirection,
	standingFitMirrors
} from '../../src/lib/rig/directions.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { flipH, keepMirroredFacing } from '../../src/lib/rig/mirror.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import { equipmentFixture } from './equipment-fixture.ts';

test('South-only standing gear can be previewed on mirrored East without replacing saved West gear', async () => {
	const project = await equipmentFixture();
	const { rig, items } = project.manifest;
	const [body, hat] = items;
	const south = cellImg(project, body.layers[0], 'rest', 'south', 0)!;
	const west = flipH(translate(south, -1, 1));
	const hash = await cellHash(west);
	project.images.set(hash, west);
	body.layers[0].cells!.rest.west = [hash];
	rig.directions.push({ id: 'west' }, { id: 'east', mirrorOf: 'west' });
	const kept = rig.directions.filter(({ id }) => id !== 'south');
	const jacket = structuredClone(hat);
	jacket.id = 'jacket';
	jacket.layers[0].cells!.rest.west = [jacket.layers[0].cells!.rest.south![0]];
	jacket.coverage!.push('rest/west/0');
	items.push(jacket);
	const { record, newImages } = await configureDirections(
		{ manifest: project.manifest },
		kept,
		project.images
	);
	const target = { manifest: record.manifest, images: new Map([...project.images, ...newImages]) };
	const east = kept.find(({ id }) => id === 'east')!;
	hat.baseCut = { rest: { south: [[50 * 64 + 20]] } };
	const fit = await fitStandingDirection(project, hat, 'south', target, east, 'rest');
	const reassigned = structuredClone(project.manifest);
	const moved = relocateItem(reassigned, hat, requireSlot(reassigned, 'main_hand'))!;
	const movedFit = await fitStandingDirection(
		{ ...project, manifest: reassigned },
		moved,
		'south',
		target,
		east,
		'rest'
	);
	expect(movedFit?.layers[0].cells).toEqual(fit?.layers[0].cells);
	expect(fit?.alignment).toEqual({ dx: -1, dy: 1, different: 0, union: 1 });
	expect(fit?.authored).toBe('west');
	expect(fit?.alignedOutline).toBe(true);
	expect(fit?.cut).toEqual([51 * 64 + 44]);
	expect(standingFitMirrors(target, 'rest', 'west', fit!.layers)).toBe(true);
	const targetBody = target.manifest.items.find(({ id }) => id === rig.baseItem)!;
	const transparentRgb = flipH(west);
	transparentRgb.data[0] = 200;
	const transparentRgbHash = await cellHash(transparentRgb);
	target.images.set(transparentRgbHash, transparentRgb);
	targetBody.layers[0].cells!.rest.east = [transparentRgbHash];
	expect(standingFitMirrors(target, 'rest', 'west', fit!.layers)).toBe(true);
	targetBody.layers[0].cells!.rest.east = [hash];
	expect(standingFitMirrors(target, 'rest', 'west', fit!.layers)).toBe(false);
	delete targetBody.layers[0].cells!.rest.east;
	const sourceHat = cellImg(project, hat.layers[0], 'rest', 'south', 0)!;
	const authored = fit!.images.get(fit!.layers[0].cells!.rest.west![0]!)!;
	expect(flipH(authored).data).toEqual(translate(sourceHat, -1, 1).data);
	expect(
		target.manifest.items.find(({ id }) => id === jacket.id)?.layers[0].cells?.rest.west
	).toEqual(jacket.layers[0].cells?.rest.west);
	expect(
		target.manifest.items.find(({ id }) => id === hat.id)?.layers[0].cells?.rest.west
	).toBeUndefined();
	const fitted = target.manifest.items.find(({ id }) => id === hat.id)!;
	addStandingDirectionFit(fitted, fit!, 'rest');
	for (const [hash, image] of fit!.images) target.images.set(hash, image);
	expect(cellImg(target, fitted.layers[0], 'rest', 'east', 0)?.data).toEqual(
		translate(sourceHat, -1, 1).data
	);
	expect(fitted.coverage).toEqual(['rest/west/0']);
	const atEdge = makeImg(64, 64);
	atEdge.data.set([30, 40, 50, 255]);
	const edgeHash = await cellHash(atEdge);
	project.images.set(edgeHash, atEdge);
	hat.layers[0].cells!.rest.south = [edgeHash];
	expect(await fitStandingDirection(project, hat, 'south', target, east, 'rest')).toBeUndefined();
});

test('standing fit distinguishes an outline variation from a displaced silhouette', async () => {
	const source = await equipmentFixture();
	const [body, item] = source.manifest.items;
	const hash = body.layers[0].cells!.rest.south![0]!;
	const makeBody = (x: number, y: number) => {
		const image = makeImg(64, 64);
		for (let dy = 0; dy < 3; dy++)
			for (let dx = 0; dx < 3; dx++)
				image.data.set([80, 40, 20, 255], ((y + dy) * image.w + x + dx) * 4);
		return image;
	};
	const from = makeBody(20, 50);
	source.images.set(hash, from);
	const target = structuredClone(source);
	const to = makeBody(20, 50);
	to.data.set([80, 40, 20, 255], (52 * to.w + 23) * 4);
	target.images.set(hash, to);
	const view = { id: 'south' } as const;
	expect(
		(await fitStandingDirection(source, item, 'south', target, view, 'rest'))?.alignedOutline
	).toBe(true);
	const stray = makeBody(20, 50);
	stray.data.set([80, 40, 20, 255], (52 * stray.w + 19) * 4);
	target.images.set(hash, stray);
	const stable = await fitStandingDirection(source, item, 'south', target, view, 'rest');
	expect(stable?.alignment).toEqual({ dx: 0, dy: 0, different: 1, union: 10 });
	const diagonal = makeBody(20, 50);
	diagonal.data.set([80, 40, 20, 255], (53 * diagonal.w + 23) * 4);
	target.images.set(hash, diagonal);
	expect(
		(await fitStandingDirection(source, item, 'south', target, view, 'rest'))?.alignedOutline
	).toBe(true);
	const hole = makeBody(20, 50);
	hole.data[(51 * hole.w + 21) * 4 + 3] = 0;
	target.images.set(hash, hole);
	expect(
		(await fitStandingDirection(source, item, 'south', target, view, 'rest'))?.alignedOutline
	).toBe(false);
	target.images.set(hash, to);
	to.data.set([80, 40, 20, 255], (52 * to.w + 27) * 4);
	expect(
		(await fitStandingDirection(source, item, 'south', target, view, 'rest'))?.alignedOutline
	).toBe(false);
});

test('Try on keeps a facing that only mirrors the look', () => {
	const rig = {
		directions: [
			{ id: 'south' as const },
			{ id: 'east' as const },
			{ id: 'west' as const, mirrorOf: 'east' as const },
			{ id: 'north-east' as const },
			{ id: 'north-west' as const }
		]
	};
	expect(keepMirroredFacing(rig, 'east', 'west')).toBe('west');
	expect(
		keepMirroredFacing(
			{ directions: [{ id: 'west' }, { id: 'east', mirrorOf: 'west' }] },
			'west',
			'east'
		)
	).toBe('east');
	expect(keepMirroredFacing(rig, 'north-east', 'north-west')).toBe('north-east');
	expect(keepMirroredFacing(rig, 'south', 'west')).toBe('south');
	expect(keepMirroredFacing(rig, 'east', 'east')).toBe('east');
});
