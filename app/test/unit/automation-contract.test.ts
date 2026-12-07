import { expect, test } from 'vitest';
import { LocalizedError } from '../../src/lib/message.ts';
import {
	errorData,
	playbackIndexOf,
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
	// A pattern matches the whole value only through its anchors, as JSON Schema defines it.
	expect(() => validate({ type: 'string', pattern: 'b' }, 'abc')).not.toThrow();
	expect(() => validate(schema, { directions: [] })).toThrow(
		'input.directions needs at least 1 entry'
	);
	expect(() => validate(schema, { directions: ['south', 'south'] })).toThrow(
		'input.directions may not repeat an entry'
	);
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
		'Keep or dismiss this character’s item drafts before adjusting the frame.',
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
