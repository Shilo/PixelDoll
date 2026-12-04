import { expect, test } from 'vitest';
import { agentFiles } from '../../src/lib/export/agent-docs.ts';
import { exportFiles } from '../../src/lib/export/export.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import { CURRENT_FORMAT, EXPORT_ENGINES, type Project } from '../../src/lib/store/manifest.ts';

async function fixture(name = 'Portable'): Promise<Project> {
	const image = makeImg(64, 64);
	image.data.set([100, 100, 100, 255], 0);
	const hash = await cellHash(image);
	return {
		images: new Map([[hash, image]]),
		manifest: {
			format: CURRENT_FORMAT,
			name,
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
	expect(text(result.entries as { name: string; data: unknown }[], 'AGENTS.md')).toContain(
		'# PixelDoll paper-doll export'
	);
	const agents = text(result.entries, 'AGENTS.md');
	expect(text(result.entries, 'CLAUDE.md')).toBe('@AGENTS.md\n');
	for (const engine of engines)
		expect(agents, engine).toContain(engine === 'generic' ? '# PNG + JSON' : `${engine}/README`);
	expect(agents).not.toContain('# RPG Maker');
	expect(result.entries.some(({ name }) => name.startsWith('docs/'))).toBe(false);
});

test('the agent docs are identical for every character and carry no prompts or names', async () => {
	const build = async (name: string) => {
		const project = await fixture(name);
		project.manifest.exportId = name.toLowerCase().replaceAll(' ', '-');
		return exportFiles(project, { engines: ['phaser', 'godot'], baked: false });
	};
	const first = await build('First hero');
	const second = await build('Second hero');
	expect(first.errors).toEqual([]);
	expect(second.errors).toEqual([]);
	for (const name of ['AGENTS.md', 'CLAUDE.md']) {
		const doc = text(first.entries as { name: string; data: unknown }[], name);
		expect(doc, name).toBe(text(second.entries as { name: string; data: unknown }[], name));
		expect(doc, name).not.toContain('First hero');
		expect(doc, name).not.toContain('Second hero');
		expect(doc, name).not.toContain('second-hero');
		expect(doc, name).not.toContain('secret prompt');
	}
});

test('the agent files cover every engine the app can export', () => {
	const files = agentFiles(EXPORT_ENGINES);
	const names = files.map((file) => file.name);
	expect(new Set(names).size).toBe(names.length);
	expect(names).toEqual(['AGENTS.md', 'CLAUDE.md']);
	expect(files[1].data).toBe('@AGENTS.md\n');
	const agents = String(files[0].data);
	expect((agents.match(/^# (?!PixelDoll).*$/gm) ?? []).length).toBe(EXPORT_ENGINES.length);
	expect(agentFiles(['phaser', 'phaser'])).toEqual(agentFiles(['phaser']));
});

test.each([
	['phaser', 'Phaser', 'PaperdollContainer.js'],
	['phaser-ae', 'Phaser AE', 'paperdoll.js']
] as const)(
	'a linked %s folder points both root guides at the shared runtime',
	async (engine, name, file) => {
		const result = await exportFiles(await fixture(), {
			engines: [engine],
			baked: false,
			layout: 'folder'
		});
		expect(result.errors).toEqual([]);
		const entry = `Load the character in ${name} with ../pixeldoll-${engine}/${file}.`;
		expect(text(result.entries, 'README.txt')).toContain(entry);
		expect(text(result.entries, 'AGENTS.md')).toContain(entry);
	}
);

// The files named as integration entry points must exist in their target package.
const ENGINE_FILES: Record<string, string[]> = {
	generic: ['sprites/base/idle.png'],
	godot: ['godot/Paperdoll.tscn', 'godot/paperdoll.gd', 'godot/library.tres'],
	unity: ['unity/Runtime/Paperdoll.cs', 'unity/Editor/PixelDollImporter.cs'],
	phaser: ['phaser/PaperdollContainer.js', 'phaser/types.d.ts'],
	'phaser-ae': ['phaser-ae/paperdoll.js', 'phaser-ae/paperdoll.d.ts', 'phaser-ae/assets.json'],
	javascript: ['javascript/paperdoll.mjs', 'javascript/paperdoll.d.mts', 'javascript/example.html'],
	gdevelop: ['gdevelop/game.json', 'gdevelop/Paperdoll.js'],
	aseprite: ['aseprite/README.txt']
};

test('each engine doc names files that the export really contains', async () => {
	for (const [id, expected] of Object.entries(ENGINE_FILES)) {
		const engine = id as (typeof EXPORT_ENGINES)[number];
		const result = await exportFiles(await fixture(), {
			engines: [engine],
			baked: false
		});
		expect(result.errors, engine).toEqual([]);
		const names = new Set(result.entries.map((entry) => entry.name));
		for (const path of [
			'AGENTS.md',
			'CLAUDE.md',
			'README.txt',
			'manifest.json',
			...(engine === 'generic' ? [] : [`${engine}/README.txt`]),
			...expected
		]) {
			expect(names.has(path), `${engine}: ${path}`).toBe(true);
		}
		const doc = text(result.entries as { name: string; data: unknown }[], 'AGENTS.md');
		expect(doc.length, engine).toBeGreaterThan(200);
	}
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
		expect(readme).toContain('sprites/');
		expect(readme).not.toContain('.source.png');
		for (const path of ['outfits/', 'strips/', '.pixeldoll/project.json'])
			expect(readme.includes(path), path).toBe(result === expanded);
	}
});
