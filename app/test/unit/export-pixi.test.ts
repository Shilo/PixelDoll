import { expect, test } from 'vitest';
import { exportFiles } from '../../src/lib/export/export.ts';
import { javascriptRuntime } from '../../src/lib/export/javascript.ts';
import { equipmentFixture } from './equipment-fixture.ts';

test('PixiJS archives include the adapter, JavaScript runtime, and integration guide', async () => {
	const result = await exportFiles(await equipmentFixture(), { engines: ['pixi'], baked: false });
	expect(result.errors).toEqual([]);
	expect(result.entries.map(({ name }) => name)).toEqual(
		expect.arrayContaining(['pixi/pixi-paperdoll.mjs', 'pixi/paperdoll.mjs', 'pixi/README.txt'])
	);
	const runtime = result.entries.find(({ name }) => name === 'pixi/paperdoll.mjs')!;
	expect(new TextDecoder().decode(runtime.data)).toBe(javascriptRuntime.files[0].data);
});
