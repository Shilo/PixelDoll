import { beforeEach, expect, test, vi } from 'vitest';
import { DEFAULT_MOVE } from '../../src/lib/rig/rig.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import * as projects from '../../src/lib/store/project.ts';
import type { Project } from '../../src/lib/store/manifest.ts';
import { enhancePlan, enhanceRecovery } from '../../src/studio/automation/paid/enhancePlan.ts';
import { b64 } from '../../src/studio/create.ts';
import { api } from '../../src/lib/pixellab/client.ts';
import { enhancePrompt } from '../../src/studio/promptEnhance.ts';
import { newCharacterDraft, writeDetails, writeTrait } from '../../src/studio/characterConfig.ts';
import { enhancedDetails } from '../../src/studio/enhanceCharacter.ts';
import { equipmentFixture } from './equipment-fixture.ts';

vi.mock('../../src/lib/app.svelte.ts', () => ({ app: { key: '', keyRejected: false } }));
vi.mock('../../src/lib/pixellab/client.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/pixellab/client.ts')>()),
	api: vi.fn()
}));
vi.mock('whisper-i18n/svelte', () => ({ t: (key: string) => key, formatNumber: String }));
vi.mock('../../src/lib/i18n.ts', () => ({
	displayMessage: (value: string | { key: string }) =>
		typeof value === 'string' ? value : value.key,
	displayNestedMessage: (value: string | { key: string }) =>
		typeof value === 'string' ? value : value.key
}));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: { id: 'rig-fixture' },
	flushSave: async () => {}
}));
vi.mock('../../src/studio/promptSuggestions.svelte.ts', () => ({ promptSuggestions: () => [] }));
vi.mock('../../src/studio/settingsDefaults.svelte.ts', () => ({
	currentItemDrawing: () => 'skeleton'
}));

const characterId = 'rig-fixture';
const signal = new AbortController().signal;
let project: Project;

beforeEach(async () => {
	vi.restoreAllMocks();
	vi.mocked(api).mockReset().mockResolvedValue({ enhanced_prompt: 'Rewritten prompt' });
	project = await equipmentFixture();
	const { rig, items } = project.manifest;
	rig.animations[0].id = DEFAULT_MOVE;
	for (const item of items) {
		const cells = item.layers[0].cells!;
		cells[DEFAULT_MOVE] = cells.rest;
		delete cells.rest;
	}
	const base = items[0].layers[0].cells![DEFAULT_MOVE].south![0]!;
	rig.rest = {
		south: { image: base, keypoints: LABELS.map((label) => ({ label, x: 0.5, y: 0.5 })) }
	};
	const rec = {
		id: characterId,
		savedAt: '',
		origin: 'studio' as const,
		manifest: project.manifest
	};
	vi.spyOn(projects, 'loadProject').mockResolvedValue({ rec, project });
});

const enhanceInput = ({ kind, prompt, ...context }: Record<string, unknown>) => ({
	kind,
	text: prompt,
	context
});

const request = async (args: Record<string, unknown>) => {
	const plan = await enhancePlan(enhanceInput(args), signal);
	const enhancedText = await enhancePrompt(
		'fixture-key',
		plan.spec,
		plan.text,
		plan.outputLimit,
		signal,
		{
			scope: 'fixture-enhance',
			label: plan.label
		}
	);
	const [, method, path, body] = vi.mocked(api).mock.lastCall!;
	return { plan, request: { method, path, body }, enhancedText };
};
const standing = async () => {
	const hash = project.manifest.items[0].layers[0].cells![DEFAULT_MOVE].south![0]!;
	return b64(project.images.get(hash)!);
};

test('a character sends its whole appearance with the settings Studio sends, and keeps only the Details prose', async () => {
	const { plan, request: sent } = await request({
		kind: 'character',
		prompt: 'freckled ranger',
		traits: { build: 'Slender' },
		bodySize: 100,
		camera: 'side',
		outline: 'lineless',
		detail: 'low detail'
	});
	expect(sent.path).toBe('/enhance-character-v3-prompt');
	expect(sent.body).toMatchObject({
		description: expect.stringContaining('freckled ranger'),
		image_size: { width: 100, height: 100 },
		view: 'side',
		outline: 'lineless',
		detail: 'low detail'
	});
	expect((sent.body as { description: string }).description).toMatch(/Slender/i);
	// The selected trait stays authoritative: its line never comes back in the Details prose.
	expect(plan.accept('Build: Slender\nA freckled ranger with a green hood')).toBe(
		'A freckled ranger with a green hood'
	);
	expect(plan.accept('Build: Slender')).toEqual({
		rejected: 'create.form.noDetails',
		tooLong: false
	});
	// Fits the provider reply limit, but the selected build adds prose to the submitted prompt.
	const returnedText = 'x'.repeat(plan.outputLimit);
	expect(plan.accept(returnedText)).toEqual({ rejected: 'create.form.tooLong', tooLong: true });
	const recovery = enhanceRecovery(plan, returnedText);
	expect(recovery.returnedText).toBe(returnedText);
	expect(recovery.shortenedText).toBeTruthy();
	expect(plan.accept(recovery.shortenedText!)).toBe(recovery.shortenedText);
});

test('shortening Details cannot turn cut prose into a retained trait line', () => {
	const draft = newCharacterDraft();
	writeTrait(draft, 'kind', 'Orc');
	writeTrait(draft, 'build', 'Broad');
	writeDetails(draft, 'x');
	const limit = 2001 - draft.prompt.length;
	const traitLine = '\nKind: Elf';
	const prose = 'a'.repeat(limit - traitLine.length);
	const returned = prose + traitLine + ' warrior with a red cloak';
	const shortened = enhancedDetails(draft, returned, true);
	expect(shortened).toBe(prose);
	if (typeof shortened !== 'string') throw new Error('Expected usable Details');
	writeDetails(draft, shortened);
	expect(draft.prompt).toContain('Kind: Orc\nBuild: Broad');
	expect(draft.prompt.length).toBeLessThanOrEqual(2000);
});

test('an item is described alone on its own transparent canvas for the character', async () => {
	const { request: sent } = await request({
		kind: 'item',
		characterId,
		slot: 'head',
		prompt: 'iron helmet'
	});
	expect(sent).toMatchObject({
		path: '/enhance-pixen-prompt',
		body: {
			description: 'iron helmet',
			image_size: { width: 64, height: 64 },
			no_background: true,
			view: 'low top-down'
		}
	});
});

test('a Move reads its start frame, and a loop ends on that frame unless the model takes none', async () => {
	const first = { type: 'base64', base64: await standing(), format: 'png' };
	const { request: once } = await request({
		kind: 'move',
		characterId,
		prompt: 'a slow wave',
		model: 'pixminimax',
		frames: 8
	});
	expect(once).toMatchObject({ path: '/enhance-animation-v3-prompt' });
	expect(once.body).toEqual({
		first_frame: first,
		action: 'a slow wave',
		engine: 'pixminimax',
		frame_count: 8
	});
	const { request: looped } = await request({
		kind: 'move',
		characterId,
		prompt: 'a slow wave',
		model: 'v3',
		loop: true
	});
	expect(looped.body).toMatchObject({ first_frame: first, last_frame: first, engine: 'v3' });
	const { request: skeleton } = await request({
		kind: 'move',
		characterId,
		prompt: 'a slow wave',
		model: 'skeleton-v3',
		loop: true
	});
	expect(skeleton.body).not.toHaveProperty('last_frame');
	expect(skeleton.body).toMatchObject({ engine: 'pixminimax' });
	const { request: withEnd } = await request({
		kind: 'move',
		characterId,
		prompt: 'a slow wave',
		model: 'pixminimax',
		endFrom: { clip: DEFAULT_MOVE, cell: 0 }
	});
	expect(withEnd.body).toMatchObject({ first_frame: first, last_frame: first });
});

test('a State reads the source frame as one still pose', async () => {
	const { request: sent } = await request({
		kind: 'state',
		characterId,
		prompt: 'arms crossed, frowning'
	});
	expect(sent.body).toEqual({
		first_frame: { type: 'base64', base64: await standing(), format: 'png' },
		action: 'arms crossed, frowning',
		engine: 'v3',
		frame_count: 1
	});
});

test('refuses arguments Studio would not send', async () => {
	const refused = (args: Record<string, unknown>, message: RegExp) =>
		expect(enhancePlan(enhanceInput(args), signal)).rejects.toThrow(message);
	await refused({ kind: 'outfit', prompt: 'x' }, /Choose kind: character, item, move, state/);
	await refused({ kind: 'item', prompt: '  ', characterId, slot: 'head' }, /prompt to enhance/);
	await refused({ kind: 'move', prompt: 'x'.repeat(501), characterId }, /at most 500/);
	await refused({ kind: 'item', prompt: 'helmet', characterId, slot: 'wings' }, /slot/i);
	await refused(
		{ kind: 'item', prompt: 'helmet', characterId, frame: 0 },
		/^context field "frame" does not apply to kind item\.$/
	);
	await refused({ kind: 'move', prompt: 'wave', characterId, direction: 'north' }, /south/);
	await refused(
		{ kind: 'move', prompt: 'wave', characterId, model: 'pro' },
		/^Choose a Move model: pixminimax, skeleton-v3, v3\.$/
	);
	await refused({ kind: 'move', prompt: 'wave', characterId, model: 'v3', frames: 5 }, /frames/);
	await refused({ kind: 'state', prompt: 'calm', characterId, sourceClipId: 'jump' }, /No clip/);
	await refused(
		{ kind: 'character', prompt: 'elf', bodySize: 7 },
		/^context\.bodySize must be at least 32$/
	);
	await refused(
		{ kind: 'item', prompt: 'helmet', characterId: 'fixture:demo', slot: 'head' },
		/demo|copy/i
	);
});
