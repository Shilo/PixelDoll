import { expect, test } from 'vitest';
import { validate, type JsonSchema } from '../../src/studio/automation/contract.ts';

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
