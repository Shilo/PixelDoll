import { readFile } from 'node:fs/promises';
import { loadFixture } from '../../src/lib/compose/fixture.ts';

// Decode and hash the demo once per file. Never share mutable pixels, maps or manifests.
let demo: ReturnType<typeof loadFixture> | undefined;
export async function demoFixture() {
	const root = new URL('../../public/fixtures/s2/', import.meta.url);
	demo ??= loadFixture((file) => readFile(new URL(file, root)));
	return structuredClone(await demo);
}

/** The demo without its Standing state (DEFAULT_MOVE), like an imported character that has none. */
export function withoutStanding<T extends Awaited<ReturnType<typeof loadFixture>>>(project: T): T {
	const { rig, items } = project.manifest;
	rig.animations = rig.animations.filter(({ id }) => id !== 'default');
	for (const item of items) {
		for (const layer of item.layers) delete layer.cells?.default;
		if (item.coverage) item.coverage = item.coverage.filter((key) => !key.startsWith('default/'));
	}
	return project;
}
