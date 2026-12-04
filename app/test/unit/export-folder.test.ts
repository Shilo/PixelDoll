import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { buildExport } from '../../src/lib/export/build.ts';
import { unzip } from '../../src/lib/store/zip.ts';
import { hasRuntime } from '../../src/lib/project-folder/layout.ts';
import { engines, exportOptions, folderExportFixture } from './export-folder-fixture.ts';
import zipGolden from './export-folder-zip-golden.json';

const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
const decoder = new TextDecoder();
const runtimeFiles = {
	godot: ['paperdoll.gd', 'AGENTS.md', 'CLAUDE.md'],
	phaser: ['PaperdollContainer.js', 'types.d.ts', 'AGENTS.md', 'CLAUDE.md'],
	'phaser-ae': ['paperdoll.js', 'paperdoll.d.ts', 'types.d.ts', 'AGENTS.md', 'CLAUDE.md'],
	javascript: ['paperdoll.mjs', 'paperdoll.d.mts', 'types.d.ts', 'AGENTS.md', 'CLAUDE.md'],
	unity: [
		'Runtime/Paperdoll.cs',
		'Runtime/PixelDoll.Runtime.asmdef',
		'Editor/PixelDollImporter.cs',
		'Editor/PixelDoll.Editor.asmdef',
		'AGENTS.md',
		'CLAUDE.md'
	]
} as const;

// Pin each published revision's paths and bytes together. Keep old revision pins when adding a new one. (Revision 1
// was re-pinned before release, when the runtime folders gained their agent docs.)
const revisionGoldens: Record<keyof typeof runtimeFiles, Record<number, string>> = {
	godot: {
		1: '36d78d90e69c82f893d59fa5b43e37034f16e01d9d3ee0059d9bcf77c1699eca',
		2: 'e64e83b04c53ad54efecf12ce94e308f7da26b4880d7c7b8bb5ca642e6526dd7',
		3: 'fb9476eec1c41939768ec56cdcd4441ce8f7d392dd07d8bb18f2a990a02137eb',
		4: '2b554b9a950718670a34a67a4fd2d627d68635a0df9fd9c2711dec8bed5719fc'
	},
	phaser: {
		1: '5b65b219d3e7dba5ec472bd64eaca071ba57958bc93a66e77e9863bb5f703632',
		2: '69e4bd1f391187c474298a09e9f2b90bb222cb55c87a55c6ef9a68da1a634382',
		3: '1f27d0c87698477bbfd5e561bb83180f483d864e3b86372b82bd7ed8695c6916',
		4: '1fe2ec12e678814d92c1f3fb93dbea65c6d76fe6399a4958962d8be3d2cf2fca',
		5: '5e9315a1a54f38aee56d189f9e55d9531affdc180bc04642f388304193f964f3',
		6: '17d16364cdeb689395b8b6fecbd32b8d2cec558d3ecd8859cba0e57a30666789',
		7: 'b72528eb6e3939b9f88cc684fd2d3d1842bb1eb40d8b527fa3dc00afd62cf34d',
		8: 'c629327f85b5be8cc65a6ca1aef6155e19ee80f161591c1d6c907c154abba5b3',
		9: '0f4c50e30d3c34d85f01b64b782273616527c97c2619fa44c0a7c3d880168b6d',
		10: '168518d713e795eb555e1592222e05338f73d476d00316451f65121e1b6c8cf8',
		11: 'dc9a241e2cfdde9e0d8f16e4cde91f2773db9ac26dc948db4ceadb0006196bf6',
		12: 'b19b21484eb50e98569a193e919b143ac282abe19de5e83648e9c22c27eafc4b',
		13: 'de13af65a726ce8ea4d962939b6e8a0f8f0399849d861f97a41829177455acf7'
	},
	'phaser-ae': {
		1: 'dd4f21b017a8a5fa43a356d7b9dc69dc7e24e3da63ba5207c873fec71b81fc1c',
		2: '99732f47cbc4c06ec1f3b3476dca0d1f0ae22d5234b012c8af49acdd7138f8a9',
		3: 'e1c2dc825fd1da5b6aba5c1a07fb447b823d0a3403a809adf847a1620219169f',
		4: '88bf05ebc761215bc512946ff2a4a9dddd79e3fee22fe155e34bc4a08575e017',
		5: '27b67f1fce98fd30f691d5c6d97489df4f20579daed10c77fa214ed2b1b50782',
		6: 'c8af0815bbfee04dd30fbaca276a559ef6938e27e744dcda010f75f711ec1f3d',
		7: '05edd92a38185310d21e950452f6d076ba87f81b3a26b36a51a301390b625aa4',
		8: '217f2cd034388f934f2f6675fad71aaf89802ce61decfe11ca7c37989de32a4f',
		9: 'd4792961d28c146f9da69bde071a24e7c931761c21693a9393fcfb669728de76',
		10: 'd441588668d638e318a0d886305abefd7d6c6d0cc4c90354201c2b65ba8ad2ae',
		11: '3857a1b39fa5e5605d8bd6a4d73955f93f5bed52e535fdc834adbfc83b393488',
		12: '2531b472a924300027800457f7054b224c11cd3c441013d018e282f222d2826d',
		13: 'ccb38458c1395c1a68c491c21f5806e4dfa96f0ee9f11db15e948ed2736b834e'
	},
	javascript: {
		1: '8a446ecfb56566f7fae8da03b451fd8d0ecf06a0c6f8761467fc769a20dcc2ed',
		2: '99dd2bd8e4d7b8aa13d7dc4cb75f8dc04479ee397a43742a3ead39351094fba9',
		3: '27b9cd699e0c9a60e693754059f19348e2197a46bc7e555366cb528b8bdc5189',
		4: '7eb7daa47a7b1163d5558cfd2068c2f9de2260e7b377e43b337ba1d423da8f6a',
		5: '0c642d838dfe745d46b74920cc28c8e62b25e2bb8d001782ff558baa1b5e3a24',
		6: '03ad0d74f96f99e7fee9b0ce1382863b1967c922daed31cf023c27606b435d23'
	},
	unity: {
		2: 'ada697c9ac5fef326e92340f94483bb8965ce9d75f7e9213ed83210e9e88058d',
		3: '9a57d0981e9e31af5e92ae911c7af0d4e93d4cb30424f054f1c688066b131c34',
		4: 'ff1867657f8329162eaa656706755f17b5f4b5367d917254a0653d74fe15019f',
		5: '1feea1917f392f26de44006d42890739316b0003a9e16033e85656fe1624c20b'
	}
};

// Fixed clock and outfit sheets make the v3 ZIP inventory and encoded bytes reproducible.
test.each(engines)('%s ZIP delivers the v3 archive and every entry', async (engine) => {
	const built = await buildExport(await folderExportFixture(), exportOptions(engine));
	expect(built.kind).toBe('requested');
	if (built.kind !== 'requested') throw new Error(JSON.stringify(built.errors));
	const archive = await unzip(built.zip!);
	const entryHashes = Object.fromEntries([...archive].map(([name, data]) => [name, sha256(data)]));
	expect(built.bundle).toBeUndefined();
	if (engine !== 'rpg-maker' && engine !== 'rpg-maker-xp') {
		const notes = decoder.decode(archive.get('README.txt'));
		expect(notes).toContain('rest: Only south; other views are empty.');
		expect(notes).not.toMatch(/^hat:.*\bwalk\b/im);
	}
	expect(entryHashes).toEqual(zipGolden[engine].entries);
	expect(sha256(built.zip!)).toBe(zipGolden[engine].archive);
});

test.each(engines)('%s folder keeps character files and separates its runtime', async (engine) => {
	const project = await folderExportFixture();
	const options = exportOptions(engine);
	const zip = await buildExport(project, { ...options, layout: 'zip' });
	const folder = await buildExport(project, { ...options, layout: 'folder' });
	expect(folder.kind).toBe('requested');
	expect(zip.kind).toBe('requested');
	if (folder.kind !== 'requested' || zip.kind !== 'requested') throw new Error('Build failed.');
	expect(folder.zip).toHaveLength(0);
	expect(folder.retime).toBeDefined();
	// Project folder publishing refuses a build whose runtime disagrees with its own list of runtime engines.
	expect(!!folder.bundle).toBe(hasRuntime(engine));
	if (!Object.hasOwn(runtimeFiles, engine)) {
		expect(folder.bundle).toBeUndefined();
		expect(folder.entries).toEqual(zip.entries);
		return;
	}
	const sharedEngine = engine as keyof typeof runtimeFiles;
	const bundle = folder.bundle!;
	expect(bundle.engine).toBe(sharedEngine);
	expect(Number.isSafeInteger(bundle.revision) && bundle.revision >= 1).toBe(true);
	const digest = sha256(
		JSON.stringify(bundle.files.map(({ name, data }) => [name, sha256(data)]).sort())
	);
	expect(
		digest,
		`${sharedEngine} bundle bytes changed. Bump the runtime revision and pin its new digest.`
	).toBe(revisionGoldens[sharedEngine][bundle.revision]);
	expect(bundle.files.map(({ name }) => name)).toEqual(runtimeFiles[sharedEngine]);
	// The digest pins alone would accept a re-pinned bundle without the source line.
	if (sharedEngine === 'phaser' || sharedEngine === 'phaser-ae' || sharedEngine === 'javascript') {
		const header = '// Generated by PixelDoll (https://github.com/Shilo/PixelDoll)\n';
		expect(decoder.decode(bundle.files[0].data.subarray(0, header.length))).toBe(header);
	}
	const embedded = new Set(bundle.files.map(({ name }) => sharedEngine + '/' + name));
	expect(folder.entries.map(({ name }) => name)).toEqual(
		zip.entries.filter(({ name }) => !embedded.has(name)).map(({ name }) => name)
	);

	project.manifest.name = 'Another character';
	const another = await buildExport(project, {
		...options,
		exportedAt: '2026-02-02T00:00:00.000Z',
		look: { items: { body: 'base' }, variants: {} },
		layout: 'folder'
	});
	expect(another.kind).toBe('requested');
	if (another.kind === 'requested') expect(another.bundle).toEqual(bundle);

	const files = new Map(folder.entries.map(({ name, data }) => [name, decoder.decode(data)]));
	const path = `../pixeldoll-${engine}/${runtimeFiles[sharedEngine][0]}`;
	for (const name of ['README.txt', 'AGENTS.md', `${engine}/README.txt`]) {
		expect(files.get(name)).toContain(path);
		expect(files.get(name)).toContain(`copy pixeldoll-${engine} too`);
		// The guides' ../pixeldoll-<engine>/ paths start at the character folder, even from docs/ or an engine folder: say
		// so. (README.txt sits in the character folder itself.)
		if (name !== 'README.txt')
			expect(files.get(name)!.replace(/\s+/g, ' ')).toContain('relative to this character folder');
		// An engine that re-saves a published file (Godot rewrites scene paths) pauses updates: the agent guides say so.
		if (name === 'AGENTS.md')
			expect(files.get(name)!.replace(/\s+/g, ' ')).toContain("don't edit or re-save its files");
	}
	// A folder name with # or a space breaks a module import unless encoded: both Phaser guides say so.
	if (engine === 'phaser')
		expect(files.get('phaser/README.txt')!.replace(/\s+/g, ' ')).toContain('Characters%20%232');
	if (engine === 'phaser' || engine === 'phaser-ae') {
		expect(files.get(`${engine}/README.txt`)).toContain(
			`from './<folder>/pixeldoll-${engine}/${runtimeFiles[engine][0]}'`
		);
		expect(files.get(`${engine}/README.txt`)).toContain('reload a running game');
	}
	if (engine === 'godot')
		expect(files.get('godot/Paperdoll.tscn')).toContain(
			'[ext_resource type="Script" path="../../pixeldoll-godot/paperdoll.gd" id="script"]'
		);
	if (engine === 'unity') {
		const data = JSON.parse(files.get('unity/pixeldoll_unity.json')!);
		expect(data).not.toHaveProperty('exportId');
		expect(Number.isSafeInteger(data.runtimeFormat) && data.runtimeFormat >= 1).toBe(true);
		// The importer slices the layer sheets where they are; Generated/ holds only clips, controller and prefab.
		expect(files.get('unity/README.txt')).toContain('slices the layer sheets in place');
		expect(JSON.parse(decoder.decode(bundle.files[1].data)).name).toBe('PixelDoll.Runtime');
		expect(JSON.parse(decoder.decode(bundle.files[3].data))).toMatchObject({
			name: 'PixelDoll.Editor',
			references: ['PixelDoll.Runtime', 'Unity.2D.Sprite.Editor']
		});
	}
});
