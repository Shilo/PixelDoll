import { expect, test } from 'vitest';
import { exportFiles } from '../../src/lib/export/export.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import { CURRENT_FORMAT, EXPORT_ENGINES, type Project } from '../../src/lib/store/manifest.ts';

async function fixture(): Promise<Project> {
	const image = makeImg(64, 64);
	image.data.set([100, 100, 100, 255], 0);
	const hash = await cellHash(image);
	return {
		images: new Map([[hash, image]]),
		manifest: {
			format: CURRENT_FORMAT,
			name: 'Private sample name',
			exportId: 'private_sample_name',
			app: 'test',
			materials: [],
			rig: {
				cell: { w: 64, h: 64 },
				pivot: { x: 32, y: 60 },
				baseItem: 'base',
				baseHash: hash,
				directions: [{ id: 'south' }],
				animations: [{ id: 'idle', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] }]
			},
			slots: [{ id: 'body', z: 10, class: 'base' }],
			items: [
				{
					id: 'base',
					name: 'Base',
					slot: 'body',
					status: 'accepted',
					mirror: 'generate',
					materials: [],
					prompt: 'a secret prompt that must never reach a doc',
					provenance: [],
					baseHash: hash,
					layers: [{ id: 'main', role: 'fg', z: 10, cells: { idle: { south: [hash] } } }]
				}
			],
			presets: [{ id: 'default', name: 'Default', items: { body: 'base' }, variants: {} }]
		}
	};
}

const text = (entries: { name: string; data: unknown }[], name: string) =>
	new TextDecoder().decode(
		entries.find((entry) => entry.name === name)?.data as Uint8Array | undefined
	);

test('every engine export carries the agent map and its own engine reference', async () => {
	const engines = EXPORT_ENGINES.filter(
		(engine) => engine !== 'rpg-maker' && engine !== 'rpg-maker-xp'
	);
	const result = await exportFiles(await fixture(), { engines: [...engines], baked: false });
	expect(result.errors).toEqual([]);
	const agents = text(result.entries, 'AGENTS.md');
	expect(agents).toContain('# PixelDoll paper-doll export');
	expect(agents).not.toMatch(/Private sample name|private_sample_name|secret prompt/);
	expect(text(result.entries, 'CLAUDE.md')).toBe('@AGENTS.md\n');
	for (const engine of engines)
		expect(agents, engine).toContain(engine === 'generic' ? '# PNG + JSON' : `${engine}/README`);
	expect(agents).not.toContain('# RPG Maker');
	expect(result.entries.some(({ name }) => name.startsWith('docs/'))).toBe(false);
});

test('the first entry guides readers to the manifest and the files actually included', async () => {
	const project = await fixture();
	const lean = await exportFiles(project, { engines: ['generic'], baked: false });
	const expanded = await exportFiles(project, {
		engines: ['generic'],
		baked: true,
		directionStrips: true,
		includeEditable: true
	});
	for (const result of [lean, expanded]) {
		expect(result.errors).toEqual([]);
		expect(result.entries[0].name).toBe('README.txt');
		const readme = new TextDecoder().decode(result.entries[0].data);
		expect(readme).toContain('Read manifest.json');
		expect(readme).toContain('See AGENTS.md');
		expect(readme).toContain('layers/');
		expect(readme).not.toContain('.source.png');
		for (const path of ['outfits/', 'strips/', '.pixeldoll/project.json'])
			expect(readme.includes(path), path).toBe(result === expanded);
	}
});
