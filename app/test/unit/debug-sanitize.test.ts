import { expect, test } from 'vitest';
import { keyForms, sanitize, storageArea } from '../../src/lib/debug/sanitize.ts';

import { workspaceKeys } from '../../src/lib/store/workspace-mode.ts';

const key = 'pl_test+key/with=signs';
const forms = keyForms([key, '', null]);

test('a debugging backup never carries a PixelLab key in any spelling', () => {
	const value = {
		message: `request failed for ${key}`,
		escaped: JSON.stringify({ k: `"${key}"` }),
		url: `https://example.test/?k=${encodeURIComponent(key)}`,
		signed: `https://example.test/?token=${key}&X-Signature=abc`,
		nested: [{ deeper: new Error(`bad ${key}`) }],
		authorization: 'Bearer something',
		apiKey: 'anything'
	};
	const text = JSON.stringify(sanitize(value, forms));
	for (const form of forms) expect(text).not.toContain(form);
	expect(text).toContain('[PixelLab key]');
	expect(text).not.toContain('X-Signature');
	expect(sanitize(value, forms)).toMatchObject({
		authorization: '[redacted]',
		apiKey: '[redacted]'
	});
});

test('a debugging backup keeps PixelDoll settings, but not the unsent New character draft', () => {
	const values = [
		['pixeldoll.theme', 'dark'],
		[workspaceKeys.creatorDraft, '{"prompt":"a private hero"}'],
		['another-app', 'its secret']
	];
	const area = storageArea(
		() =>
			({
				length: values.length,
				key: (index: number) => values[index][0],
				getItem: (name: string) => values.find(([key]) => key === name)![1]
			}) as Storage
	);
	expect(area['pixeldoll.theme']).toBe('dark');
	expect(area).toHaveProperty([workspaceKeys.creatorDraft]);
	expect(JSON.stringify(area)).not.toMatch(/private hero|its secret/);
});

test('image data, binary data and signed URL queries are replaced, IDs and prompts are kept', () => {
	const clean = sanitize(
		{
			image: `data:image/png;base64,${'A'.repeat(5000)}`,
			base64: 'QUJD'.repeat(1000),
			blob: new Blob([new Uint8Array(10)], { type: 'image/png' }),
			bytes: new Uint8Array(4),
			signed: 'https://cdn.example.test/a/b.png?X-Signature=abc&Expires=1',
			inlined: `https://cdn.example.test/a.png?img=/9j/${'A'.repeat(90)}&X-Signature=abc`,
			id: 'rig-abc',
			hash: `sha256:${'a'.repeat(64)}`,
			prompt: 'a knight with a red cape',
			when: new Date(0),
			map: new Map([['k', 1]]),
			skip: () => 1
		},
		forms
	);
	expect(clean).toEqual({
		image: '[data URL, 5022 characters]',
		base64: '[base64, 4000 characters]',
		blob: '[blob image/png, 10 bytes]',
		bytes: '[4 bytes]',
		signed: 'https://cdn.example.test/a/b.png?[query removed]',
		inlined: 'https://cdn.example.test/a.png?[query removed]',
		id: 'rig-abc',
		hash: `sha256:${'a'.repeat(64)}`,
		prompt: 'a knight with a red cape',
		when: '1970-01-01T00:00:00.000Z',
		map: [['k', 1]]
	});
});

// A 1x1 PNG, far below the length that marks a string as base64.
const tinyPng =
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/p2k2WQAAAABJRU5ErkJggg==';

test('small inline images are removed from fields, bodies and saved JSON text, and the text around them is kept', () => {
	const pixels = 'AAECAwQFBgc=';
	const clean = sanitize(
		{
			draft: { reference: { base64: tinyPng, width: 1, height: 1 } },
			raw: { type: 'rgba_bytes', base64: pixels, width: 2 },
			body: { images: [tinyPng, `data:image/png;base64,${tinyPng}`] },
			saved: JSON.stringify({ hint: 'blue hat', image: { base64: pixels }, preview: tinyPng }),
			twice: JSON.stringify(JSON.stringify({ base64: pixels, step: 'dress' })),
			error: new Error(`Rejected data:image/png;base64,${tinyPng} with status 422`),
			jpeg: '/9j/4AAQSkZJRgABAQAAAQABAAD',
			prompt: 'a data: image of a base64 wizard',
			base64: ''
		},
		forms
	);
	const text = JSON.stringify(clean);
	expect(text).not.toContain(tinyPng.slice(0, 24));
	expect(text).not.toContain(pixels);
	expect(clean).toMatchObject({
		draft: { reference: { base64: `[base64, ${tinyPng.length} characters]`, width: 1, height: 1 } },
		raw: { type: 'rgba_bytes', base64: '[base64, 12 characters]', width: 2 },
		error: { message: `Rejected [data URL, ${tinyPng.length + 22} characters] with status 422` },
		jpeg: '[base64, 27 characters]',
		prompt: 'a data: image of a base64 wizard',
		base64: ''
	});
	const saved = (clean as { saved: string }).saved;
	expect(JSON.parse(saved)).toEqual({
		hint: 'blue hat',
		image: { base64: '[base64, 12 characters]' },
		preview: `[base64, ${tinyPng.length} characters]`
	});
	expect(text).toContain('dress');
});

test('a value shared by two branches is written twice; only a cycle is cut', () => {
	const shared = { n: 1 };
	const cyclic: Record<string, unknown> = { shared, again: shared };
	cyclic.self = cyclic;
	expect(sanitize(cyclic, [])).toEqual({ shared: { n: 1 }, again: { n: 1 }, self: '[circular]' });
});

test('the debug log removes a key this tab used even after it was replaced', async () => {
	const { readDebugLog, recordDebug, rememberDebugKey } =
		await import('../../src/lib/debug/log.ts');
	rememberDebugKey('old-key-1234567890');
	rememberDebugKey('new-key-0987654321');
	recordDebug('error', 'test', [
		'request with old-key-1234567890 failed',
		{ token: 'other-secret', status: 401 }
	]);
	const { entries } = await readDebugLog();
	const text = JSON.stringify(entries.filter((entry) => entry.source === 'test'));
	expect(text).toContain('[PixelLab key]');
	expect(text).toContain('401');
	expect(text).not.toMatch(/old-key-1234567890|other-secret/);
});
