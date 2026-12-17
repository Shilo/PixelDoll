import { expect, test } from 'vitest';
import { LocalizedError } from '../../src/lib/message.ts';
import type { Manifest } from '../../src/lib/store/manifest.ts';
import {
	errorData,
	planOutfit,
	playbackIndexOf,
	tryOnLook,
	UUID_V4_PATTERN,
	validate,
	type JsonSchema
} from '../../src/studio/automation/contract.ts';

test('the validator enforces pattern, minItems and uniqueItems', () => {
	const schema: JsonSchema = {
		type: 'object',
		properties: {
			id: { type: 'string', pattern: '^[a-z]+$' },
			directions: { type: 'array', items: { type: 'string' }, minItems: 1, uniqueItems: true }
		}
	};
	expect(() => validate(schema, { id: 'abc', directions: ['south', 'east'] })).not.toThrow();
	expect(() => validate(schema, { id: 'ab1' })).toThrow('input.id has the wrong format');
	const request = {
		type: 'object',
		properties: {
			requestId: { type: 'string', minLength: 36, maxLength: 36, pattern: UUID_V4_PATTERN }
		}
	} satisfies JsonSchema;
	expect(() => validate(request, { requestId: 'req-1' })).toThrow(
		'input.requestId must be a random UUID v4, such as the requestId a dry run returns.'
	);
	// A pattern matches the whole value only through its anchors, as JSON Schema defines it.
	expect(() => validate({ type: 'string', pattern: 'b' }, 'abc')).not.toThrow();
	expect(() => validate(schema, { directions: [] })).toThrow(
		'input.directions needs at least 1 entry'
	);
	expect(() => validate(schema, { directions: ['south', 'south'] })).toThrow(
		'input.directions may not repeat an entry'
	);
});

test('a nullable type accepts null and otherwise validates as its first type', () => {
	const outfit: JsonSchema = {
		type: 'object',
		additionalProperties: { type: ['string', 'null'], maxLength: 3 }
	};
	expect(() => validate(outfit, { head: 'cap', feet: null })).not.toThrow();
	expect(() => validate(outfit, { head: 4 })).toThrow('input.head');
	expect(() => validate(outfit, { head: 'hood' })).toThrow('input.head');
});

test('a frame is the saved cell render_frames shows, found at its first playback position', () => {
	// A ping-pong move plays cells 0, 1, 2, 1: cell 2 is the third playback entry and cell 3 is never shown.
	const move = { frames: [0, 1, 2, 1].map((cell) => ({ cell })) };
	expect(playbackIndexOf(move, 2)).toBe(2);
	expect(playbackIndexOf(move, 1)).toBe(1);
	expect(playbackIndexOf(move, 3)).toBe(-1);
});

test('Studio refusals reach agents with the right code and agent wording, others stay failed', () => {
	const drafts = new LocalizedError(
		'Keep or discard this character’s newly made items before adjusting the frame.',
		'adjustFrame.errors.resolveDrafts'
	);
	expect(errorData(drafts)).toEqual({
		code: 'not_ready',
		error: expect.stringContaining('Accept or discard'),
		next: [expect.objectContaining({ tool: 'get_activity' })]
	});
	const redraw = new LocalizedError(
		'The kept directions use a different motion. Select all directions to redraw this move.',
		'moveSheet.templateRedrawAll'
	);
	expect(errorData(redraw)).toEqual({
		code: 'invalid',
		error: expect.stringContaining('omit directions')
	});
	expect(errorData(redraw).error).not.toContain('Select');
	expect(errorData(new LocalizedError('Studio text.', 'state.manageMovesInOtherTab'))).toEqual({
		code: 'failed',
		error: 'Studio text.'
	});
});

test('wear_items wears over a slot that is also taken off, and still refuses two items in one slot', () => {
	const manifest = {
		rig: { baseItem: 'base' },
		slots: [
			{ id: 'body', class: 'base' },
			{ id: 'head', class: 'worn' },
			{ id: 'feet', class: 'worn' }
		],
		items: [
			{ id: 'base', slot: 'body' },
			{ id: 'cap', slot: 'head' },
			{ id: 'hood', slot: 'head' },
			{ id: 'boots', slot: 'feet' }
		]
	} as unknown as Manifest;
	const plan = (wear: string[], takeOff: string[]) =>
		planOutfit({ manifest, drafts: [{ id: 'draft-hat', slot: 'head' }], wear, takeOff });
	expect(plan(['hood'], ['head', 'feet'])).toEqual({
		items: { head: 'hood', feet: null },
		drafts: { head: null, feet: null }
	});
	// A draft only previews over its slot, so the saved item taken off there still comes off.
	expect(plan(['draft-hat'], ['head'])).toEqual({
		items: { head: null },
		drafts: { head: 'draft-hat' }
	});
	expect(plan(['draft-hat'], [])).toEqual({ items: {}, drafts: { head: 'draft-hat' } });
	expect(() => plan(['cap', 'hood'], [])).toThrow('both use slot "head"');
	expect(() => plan([], ['body'])).toThrow('base body');
});

test('a missing Try On look names the ids that exist', () => {
	const batches = [{ id: 'b1', candidates: [{ id: 'c1' }, { id: 'c2' }] }];
	expect(tryOnLook(batches, 'b1', 'c2').candidate).toBe(batches[0].candidates[1]);
	expect(() => tryOnLook(batches, 'b1', 'draft_b1_0')).toThrow('Its candidateIds: c1, c2.');
	expect(() => tryOnLook(batches, 'draft_b1', 'c1')).toThrow('Its batchIds: b1.');
});
