// A character's mount link (mount-link.ts): the default Griffin, another character, or none, and what storage keeps.
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
	DEFAULT_MOUNT,
	mountId,
	NO_MOUNT,
	portableMount,
	ridesMount,
	storedMount
} from '../../src/lib/rig/mount-link.ts';

describe('mount links', () => {
	it('rides the Griffin without a link, and nothing with NO_MOUNT', () => {
		expect(mountId(undefined)).toBe(DEFAULT_MOUNT);
		expect(ridesMount(undefined)).toBe(true);
		expect(ridesMount({ character: 'rig-horse' })).toBe(true);
		expect(mountId({ character: NO_MOUNT })).toBe(NO_MOUNT);
		expect(ridesMount({ character: NO_MOUNT })).toBe(false);
	});

	it('stores no link for the default: the Griffin for a saved character, the bundled link for a demo', () => {
		expect(storedMount(null)).toBeNull();
		expect(storedMount({ character: DEFAULT_MOUNT })).toBeNull();
		expect(storedMount({ character: NO_MOUNT })).toEqual({ character: NO_MOUNT });
		expect(storedMount({ character: 'rig-horse' })).toEqual({ character: 'rig-horse' });
		// The Griffin demo is bundled with no mount: the Griffin is then a real choice, and No mount the default.
		const bundled = { character: NO_MOUNT };
		expect(storedMount({ character: NO_MOUNT }, bundled)).toBeNull();
		expect(storedMount({ character: DEFAULT_MOUNT }, bundled)).toEqual({
			character: DEFAULT_MOUNT
		});
		expect(storedMount(null, bundled)).toBeNull();
	});

	it('travels with a link to a demo or to none, never to a saved character', () => {
		expect(portableMount({ character: NO_MOUNT })).toEqual({ character: NO_MOUNT });
		expect(portableMount({ character: 'fixture:griffin' })).toEqual({
			character: 'fixture:griffin'
		});
		expect(portableMount({ character: 'rig-horse' })).toBeUndefined();
		expect(portableMount(undefined)).toBeUndefined();
	});

	it('bundles the Griffin demo with no mount, so it never rides a Griffin, and the Adventurer with the Griffin', async () => {
		const manifest = async (id: string) =>
			JSON.parse(await readFile(`public/fixtures/${id}/fixture.json`, 'utf8'));
		expect(ridesMount((await manifest('griffin')).rig.mount)).toBe(false);
		expect(mountId((await manifest('s2')).rig.mount)).toBe(DEFAULT_MOUNT);
	});
});
