import { expect, test, vi } from 'vitest';
import { mcpResult } from '../../src/desktop/mcp-result.ts';
import { encodeSheet, type Evidence } from '../../src/studio/automation/evidence.ts';

vi.mock('../../src/studio/automation/evidence.ts', () => ({ encodeSheet: vi.fn() }));

test('reports an image encoding failure separately from a size-based omission', async () => {
	const image: Evidence = {
		label: 'Preview',
		width: 1,
		height: 1,
		scale: 1,
		page: {
			label: 'Preview',
			kind: 'frames',
			axes: { rows: 'frame', columns: 'direction' },
			rows: [],
			columns: [],
			crop: { x: 0, y: 0, w: 1, h: 1 },
			scale: 1
		}
	};
	vi.mocked(encodeSheet).mockRejectedValueOnce(new Error('Internal encoder details'));
	const result = await mcpResult({ data: { characterId: 'rig-demo' }, images: [image] });
	expect(result.isError).toBe(true);
	expect(JSON.stringify(result)).toContain('imageEncodingFailed');
	expect(JSON.stringify(result)).not.toContain('Internal encoder details');
});
