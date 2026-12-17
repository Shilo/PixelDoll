import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from 'vitest';
import { syncRuntime } from '../../scripts/sync-runtime.mjs';

test('runtime synchronization rejects cross-module module-scope name collisions before writing', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'pixeldoll-runtime-'));
	try {
		// runtime.test.ts exercises the real CLI and regeneration in a separate consumer.
		await cp(new URL('../../src/lib/runtime/', import.meta.url), directory, { recursive: true });
		const root = pathToFileURL(directory + '/');
		const canonical = join(directory, 'timeline.js');
		const generated = join(directory, 'sources.ts');
		const generatedTypes = join(directory, 'types.d.ts');
		const source = await readFile(canonical, 'utf8');
		const transported = await readFile(generated, 'utf8');
		const transportedTypes = await readFile(generatedTypes, 'utf8');

		// Both entry points must reject collisions, including a destructured binding.
		for (const [declaration, binding] of [
			['const makeImg = 0;', 'makeImg'],
			['const { flipH = () => {} } = {};', 'flipH']
		] as const) {
			await writeFile(canonical, source + '\n' + declaration + '\n');
			for (const check of [false, true])
				await expect(syncRuntime(root, check)).rejects.toThrow(
					`timeline.js: top-level binding "${binding}" is already declared in paperdoll.js`
				);
			expect(await readFile(generated, 'utf8')).toBe(transported);
			expect(await readFile(generatedTypes, 'utf8')).toBe(transportedTypes);
		}
		await writeFile(canonical, source);
		await syncRuntime(root, false);
		await syncRuntime(root, true);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
