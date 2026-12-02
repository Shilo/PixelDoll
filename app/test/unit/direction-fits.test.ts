import { expect, test } from 'vitest';
import { cellImg } from '../../src/lib/compose/compose.ts';
import { translate } from '../../src/lib/items/items.ts';
import {
	addStandingDirectionFit,
	configureDirections,
	fitStandingDirection
} from '../../src/lib/rig/directions.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { flipH } from '../../src/lib/rig/mirror.ts';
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
	expect(fit?.alignment).toEqual({ dx: -1, dy: 1, different: 0, union: 1 });
	expect(fit?.authored).toBe('west');
	expect(fit?.cut).toEqual([51 * 64 + 44]);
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
