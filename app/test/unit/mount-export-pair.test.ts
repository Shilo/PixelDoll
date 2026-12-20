import { describe, expect, it, vi } from 'vitest';
import type { Project } from '../../src/lib/store/manifest.ts';

vi.mock('../../src/studio/mountLink.svelte.ts', () => {
	throw new TypeError('Failed to fetch dynamically imported module');
});

describe('exportMountPair', () => {
	it('leaves only mount.json out when the mount module cannot load', async () => {
		const { exportMountPair } = await import('../../src/studio/mountExportPair.ts');
		await expect(exportMountPair('rider', {} as Project, {})).resolves.toBe('unreadable');
	});
});
