import { readFile } from 'node:fs/promises';
import { loadFixture } from '../../src/lib/compose/fixture.ts';

// Decode and hash the demo once per file. Never share mutable pixels, maps or manifests.
let demo: ReturnType<typeof loadFixture> | undefined;
export async function demoFixture() {
	const root = new URL('../../public/fixtures/s2/', import.meta.url);
	demo ??= loadFixture((file) => readFile(new URL(file, root)));
	return structuredClone(await demo);
}
