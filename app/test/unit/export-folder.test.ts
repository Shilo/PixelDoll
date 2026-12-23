import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { buildExport } from '../../src/lib/export/build.ts';
import { unzip } from '../../src/lib/store/zip.ts';
import { hasRuntime } from '../../src/lib/project-folder/layout.ts';
import { engines, exportOptions, folderExportFixture } from './export-folder-fixture.ts';

const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
const decoder = new TextDecoder();

test('the XP ZIP names the sheets that Pokémon Essentials places 16 px lower', async () => {
	const project = await folderExportFixture();
	project.manifest.name = 'Scout';
	project.manifest.presets[0].name = 'Night OfFsEt';
	const xp = await buildExport(project, exportOptions('rpg-maker-xp'));
	expect(xp.kind).toBe('requested');
	const archive = await unzip(xp.zip!);
	expect(archive.has('Scout.png')).toBe(true);
	expect(archive.has('Scout_Night_OfFsEt.png')).toBe(true);
	const readme = decoder.decode(archive.get('README.txt'));
	expect(readme).toMatch(
		/16 px lower because their filenames contain "offset":\nScout_Night_OfFsEt\.png\nIf this shift is unwanted, remove "offset"/
	);
	const vx = await buildExport(project, exportOptions('rpg-maker'));
	expect(vx.kind).toBe('requested');
	const standard = await unzip(vx.zip!);
	expect(standard.has('$Scout_Night_OfFsEt.png')).toBe(true);
	expect(decoder.decode(standard.get('README.txt'))).not.toContain('16 px lower');
});

test('RPG Maker reports missing gear in a fallback row that it actually bakes', async () => {
	const project = await folderExportFixture();
	const { rig, items } = project.manifest;
	const body = items.find(({ id }) => id === rig.baseItem)!;
	const cells = body.layers[0].cells!;
	delete cells.walk.north;
	for (const id of ['spare', 'unused'])
		rig.animations.push({ id, cells: 1, frames: [{ cell: 0, ms: 100 }], loop: false });
	cells.spare = { north: cells.rest.south };
	cells.unused = { south: cells.rest.south };
	const result = await buildExport(project, exportOptions('rpg-maker'));
	expect(result.kind).toBe('requested');
	const archive = await unzip(result.zip!);
	const readme = decoder.decode(archive.get('README.txt'));
	expect(readme).toContain('hat: No frames for spare facing north.');
	expect(readme).not.toMatch(/^hat:.*unused/m);
});

const runtimeFiles = {
	godot: ['paperdoll.gd', 'AGENTS.md', 'CLAUDE.md'],
	phaser: ['PaperdollContainer.js', 'types.d.ts', 'AGENTS.md', 'CLAUDE.md'],
	'phaser-ae': ['paperdoll.js', 'paperdoll.d.ts', 'types.d.ts', 'AGENTS.md', 'CLAUDE.md'],
	javascript: ['paperdoll.mjs', 'paperdoll.d.mts', 'types.d.ts', 'AGENTS.md', 'CLAUDE.md'],
	pixi: [
		'pixi-paperdoll.mjs',
		'pixi-paperdoll.d.mts',
		'paperdoll.mjs',
		'paperdoll.d.mts',
		'types.d.ts',
		'AGENTS.md',
		'CLAUDE.md'
	],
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
		4: 'f67320bdeb284877076ccaa09e32679ee4803d09313861f85214a12abd53baee',
		5: 'cff82fed96eab4f1d2b34ee1ec4cea7ccec50ee7b849f127c732dee86ba49052',
		6: '0fb49ae6e7f879d7afd387b9d4d2f36d5ca8dfd363fb6b4ec696942a68952323',
		7: '2e31e9f8e7356a00807c54e7ac6d9c2d397d1504da6ea94e078babc7332ede45',
		8: '3d9305b02cae21f381272e9937c059c85a9111fb29b3b49f714006da2def9bb1',
		9: '177204d47645456a082e837a74eeed07b8000447000e90e7a8744cd8758bfe28',
		10: '436aa756113029448dd3f76461f034effedf05a9d0861f33545263afc0b38a4d',
		11: 'a7799ecf9810cefb3f41f5ed354dfedd44314f32191e9a86e1e5149ae52eacd0'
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
		13: 'c0418bbf71cfead927a944c1844e11b419efe17c31c764fbc7e0a3b2b13bb567',
		14: '91fcef8e42c1583c0d253dceb0b611a484ceda556c33c7925e5dd7c293d54826',
		15: '4d76f0e3aad990642de74613d63cf2d214c449c165b3f6f6b7680908b5265115',
		16: 'f4e43c084bdc34c199c44524da6debaf35cd39ed159c40a3bf85226c19fc5b2e',
		17: 'a2bd0a87cdced1b2945fedec131a556504818d05f712b2e47f0c09ac5daedafa',
		18: '57ac3b118e0b29a1718228e2faeb2df2128d5a114abfc84332cddebcc4f577dd',
		19: '33eef0a069b274ffa19e14f5035802c4c5ffd7b0096e6ceaa420aed120901cd0',
		20: '691ff55f443fa8b38f14a0a405f8abdd4301e357d22ce94cf57a811c3f5e54b9',
		21: '1af6ef8c23b6788a1212160cff67b022834b74e63131cbcf86bec7971b1b9b90',
		22: 'fd3feec47670239ef24a048fb290977bb11e97ea6273a993483c9e0818ab5ec3',
		23: '98fa53f4ee2a27920fe31fedbad65197fedb883ff3ac401321452bbf1238da4f',
		24: '06e4f3aa5999a7b50f37a3c290d3dbf2a8331c3a1eecfe6c0cfa62b0fe17fbde',
		25: 'ddbc4bc3b4e26904e777298f2290fec8a6f1927635f028b741f40d068b392f51',
		26: '5018f2fe515bd5dede4d18007e1b16a4fa5da3d3397f12ced23c2639623c07d8'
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
		13: '3891107d7a4038684913aa04deebdc8c4726aa4a403b303b73c1b472e129d9a1',
		14: 'a68bc27952d64e698b8e3c4e3c90eeb1789f259d7b2d08f72ea7d72223ddc0af',
		15: '4a6f798d80afd6d2adabd85c23ce2a46779e1d2c1c0f0020899002a458e08410',
		16: '1511374f37a15c6586a434017e56fa5666766f8883d7722c387cdfcb1c739696',
		17: 'b6e6da229d89c098ee4c38352d3ccd3e678fb79097d9e1330ede27f65fae4ac6',
		18: '85a4b418327e47634672f76b3cdf77154a36477adc1e265117d631bf990fad3e',
		19: '75684873a237187db4f7ac09bdfb6401ba9b43afc5fb1c60cedfdfe51bf8fb06',
		20: '608aa622e5acce0d766c9e1ee2f5ddb5cbc1108ca7be3c306270b4aa4a09d747',
		21: '4a2eb59108debd15a872d4bd21b954c6f15b678d996011983ff0495fb540cbef',
		22: '8385ac8fda8887306698dfa04bc413cf9a69ceb3dcbc161e076f02c3d7cf7138',
		23: 'cbdb15bc07159aa4f4c6f0c2852c3382f3c08da79c9748ca90de6358ba9d2dff',
		24: 'd153f0997001f0fbeb38118b7bf358b65cfc5e2b16168ed612f51d86a4504909',
		25: '83daff811d5b907138ee3c3abddf12d04a38d72f70581af6622ce99d4dacab3e',
		26: 'e8fb2ce00361959275983b01220aa6b3ae83f07873b124d75cf9a2e0ac46cf58'
	},
	javascript: {
		1: '8a446ecfb56566f7fae8da03b451fd8d0ecf06a0c6f8761467fc769a20dcc2ed',
		2: '99dd2bd8e4d7b8aa13d7dc4cb75f8dc04479ee397a43742a3ead39351094fba9',
		3: '27b9cd699e0c9a60e693754059f19348e2197a46bc7e555366cb528b8bdc5189',
		4: '7eb7daa47a7b1163d5558cfd2068c2f9de2260e7b377e43b337ba1d423da8f6a',
		5: '0c642d838dfe745d46b74920cc28c8e62b25e2bb8d001782ff558baa1b5e3a24',
		6: 'd66f3961fdebc0e3519e25bf4a5cb496048fe477f5b38de3693f5d8eb5ec6bbf',
		7: 'ee1b7fae5454041424434da2b52a1eccee1b41aa03f675f2ff34a4359d6e6682',
		8: '0a78c38470629a5f9a0c99712465fc57b107704cc5ef8177133ac79770f20e77',
		9: 'f5950027666fc6aa7ddc60195fb74aae8f0f6244b062a8e852049c2d469efc1b',
		10: 'fb0ae57be46e9ce456d244323f374bafe9eb56ea8bb198eb0531e1ce06588853',
		11: 'f0bb977d87b86d86168351419c385f53b90b923e61bb4abfa53a96c95e247459',
		12: 'a086c50c960c8436ee7001dce7c4e4e419f34d4160426204f88209ddf273fa73',
		13: '4956756e4f25ef7ed4f31312c882b7b9ce7d4e6563d16bf7b34518bdc71eefe9',
		14: 'edb139c0388e3e3cdf36756090e4e5ce525a0c942b5916297f86b679d7357dea',
		15: '16773c3c44909b00539c8e3b265b2602c0ff097ef6b45f7106cc92bae6f18b43',
		16: 'f753fb82ae7fe98fe8494738e9dd1c656ebb763fb68640036e2ed1f20c598f08',
		17: '15d6e2c1ec0459e378a1322a1d836c46a3bffa723cd272c2bbe282621ad94015',
		18: '31c3c67b98501ec970f37d0ad253153ff3078c906c5314a194291879dfae3fb4',
		19: '1102efe3b4c783d8f438bf832bc75079f309de6015a65370a53a3502c14ad65c'
	},
	pixi: {
		1: '450538b49d1956018a0013ce128ae8e9673f5d072feef2fbf079500aecbd04bb',
		2: '4eacd0a8ed503aeda10911e81ede2b4db1eb20fd110f2cf7970d9de509bc3cf0'
	},
	unity: {
		2: 'ada697c9ac5fef326e92340f94483bb8965ce9d75f7e9213ed83210e9e88058d',
		3: '9a57d0981e9e31af5e92ae911c7af0d4e93d4cb30424f054f1c688066b131c34',
		4: 'ff1867657f8329162eaa656706755f17b5f4b5367d917254a0653d74fe15019f',
		5: '241ca8f0018a72af06ee8d843294f88c671b5e2cef7925bd941fe400c14d0abf',
		6: 'e5e15df154f5abc673b181558b697dc9768324f00a6e36127d319fe894566aa6',
		7: '87b17b858165f08fcaecc1717d4a2eed27ec710f7001809983a10406a5b61262',
		8: 'a129934fbe8af1dfdd4e60a143d5586203b6eff21670f80655c0a43979cd90f5',
		9: '6058d2611a56db093f1ed62bad672f3da31a9fc9095481f0f97352dbb06b3f92',
		10: 'f071ef96c7742932ca6583d021e73c9e69d0ebb41d3e1191f21a5193fbd5bd18',
		11: '455ba459a8bad7b332051a0d4c7822891e6861981f29c6f86ac4f80e9eb90813',
		12: 'bc015473d3718a33b75841e8fecaf6bcd7ea83f4e8feb8d7e69052184101ce6b'
	}
};

test.each(engines)('%s folder keeps character files and separates its runtime', async (engine) => {
	const project = await folderExportFixture();
	const options = exportOptions(engine);
	const zip = await buildExport(project, { ...options, layout: 'zip' });
	const folder = await buildExport(project, { ...options, layout: 'folder' });
	expect(folder.kind).toBe('requested');
	expect(zip.kind).toBe('requested');
	if (folder.kind !== 'requested' || zip.kind !== 'requested') throw new Error('Build failed.');
	expect(zip.bundle).toBeUndefined();
	// One archive round trip protects the user-facing omissions report. Format-specific playback is
	// exercised by the UI ZIP flow, while the folder checks below protect shared runtime revisions.
	if (engine === 'generic') {
		const archive = await unzip(zip.zip!);
		const notes = decoder.decode(archive.get('README.txt'));
		expect(notes).toContain('rest: Only south; other views are empty.');
		expect(notes).not.toMatch(/^hat:.*\bwalk\b/im);
	}
	expect(folder.zip).toHaveLength(0);
	expect(folder.retime).toBeDefined();
	// Project folder publishing refuses a build whose runtime disagrees with its own list of runtime engines.
	expect(!!folder.bundle).toBe(hasRuntime(engine));
	if (!Object.hasOwn(runtimeFiles, engine)) {
		expect(folder.bundle).toBeUndefined();
		// RPG Maker's README differs in one point: a folder never lets outfits share a sheet, so none goes stale there.
		const shared = ' (outfits that look the same share one)';
		const comparable = (entries: typeof zip.entries) =>
			entries.map(({ name, data }) =>
				name === 'README.txt'
					? { name, data: decoder.decode(data).replace(shared, '') }
					: { name, data }
			);
		expect(comparable(folder.entries)).toEqual(comparable(zip.entries));
		const readme = folder.entries.find(({ name }) => name === 'README.txt')!;
		expect(decoder.decode(readme.data)).not.toContain(shared);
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
	if (engine === 'pixi') expect(files.get('pixi/example.html')).toContain(`../${path}`);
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
