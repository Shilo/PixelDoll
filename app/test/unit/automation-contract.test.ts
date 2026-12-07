import { expect, test } from 'vitest';
import {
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
