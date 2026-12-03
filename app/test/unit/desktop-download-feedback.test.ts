import { expect, test, vi } from 'vitest';
import { listenForDownloads } from '../../src/desktop/downloadFeedback.ts';
import { listenDesktop } from '../../src/desktop/native.ts';
import { toast } from '../../src/studio/state.svelte.ts';

vi.mock('../../src/desktop/native.ts', () => ({ listenDesktop: vi.fn() }));
vi.mock('../../src/studio/state.svelte.ts', () => ({ toast: vi.fn() }));
vi.mock('svelte-whisper', () => ({ getLocale: () => 'en' }));

test('reports the name chosen after a collision and a failure for an interrupted download', async () => {
	await listenForDownloads();
	const [event, finished] = vi.mocked(listenDesktop).mock.calls[0]!;
	expect(event).toBe('pixeldoll-download-finished');

	finished({ name: 'library (1).backup.zip', success: true });
	await vi.waitFor(() =>
		expect(toast).toHaveBeenCalledWith('Download saved as library (1).backup.zip.')
	);

	finished({ name: 'library (2).backup.zip', success: false });
	await vi.waitFor(() =>
		expect(toast).toHaveBeenCalledWith(
			{ key: 'download.failedRetry', vars: { label: 'library (2).backup.zip' } },
			{ tone: 'danger' }
		)
	);
});
