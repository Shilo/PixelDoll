import { describe, expect, it, vi } from 'vitest';
import type { Project } from '../../src/lib/store/manifest.ts';

vi.mock('../../src/studio/mountLink.svelte.ts', () => {
	throw new TypeError('Failed to fetch dynamically imported module');
});

describe('exportMountPair', () => {
	it('leaves only mount.json out when the mount module cannot load', async () => {
		const { exportMountPair } = await import('../../src/studio/mountExportPair.ts');
		// A rider of the default mount, so the export needs the module.
		const rider = { manifest: { rig: {} } } as Project;
		await expect(exportMountPair('rider', rider, {})).resolves.toBe('unreadable');
	});

	it('needs no mount module for a character that rides no mount', async () => {
		const { exportMountPair } = await import('../../src/studio/mountExportPair.ts');
		const walker = { manifest: { rig: { mount: { character: 'none' } } } } as unknown as Project;
		await expect(exportMountPair('rider', walker, {})).resolves.toBeUndefined();
	});
});
