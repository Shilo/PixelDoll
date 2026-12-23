// How finished background work reaches a user who left: the tab title and the sound.
import { beforeEach, expect, test, vi } from 'vitest';

const audio = vi.hoisted(() => ({ playAudioCue: vi.fn(), studioInUse: vi.fn(() => true) }));
vi.mock('../../src/studio/audio.svelte.ts', () => audio);
vi.mock('whisper-i18n/svelte', () => ({ t: (key: string) => key }));

async function work() {
	vi.resetModules();
	vi.stubGlobal('$state', (value: unknown) => value);
	const page = new EventTarget();
	vi.stubGlobal('document', page);
	vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
	vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
	const results = await import('../../src/studio/workResults.svelte.ts');
	results.watchUnseenWork();
	return { ...results, back: () => page.dispatchEvent(new Event('focus')) };
}

beforeEach(() => {
	vi.useFakeTimers();
	audio.playAudioCue.mockClear();
	audio.studioInUse.mockReturnValue(false);
	return () => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	};
});

test('the title keeps the most urgent result until the user is back', async () => {
	const { workEnded, unseenWork, back } = await work();
	workEnded('finished', false);
	expect(unseenWork()).toBe('studio.workFinished');
	workEnded('attention', false);
	workEnded('review', false);
	expect(unseenWork()).toBe('generation.status.needsAttention');
	back(); // focus moved, but Studio is still not in use
	expect(unseenWork()).toBe('generation.status.needsAttention');
	audio.studioInUse.mockReturnValue(true);
	back();
	expect(unseenWork()).toBeUndefined();
	workEnded('attention', true);
	expect(unseenWork()).toBeUndefined();
	expect(audio.playAudioCue).toHaveBeenCalledOnce();
});

test('a batch that ends in the background makes one sound, and a more urgent result another', async () => {
	const { workEnded } = await work();
	const cues = () => audio.playAudioCue.mock.calls.map(([cue]) => cue);
	workEnded('review', true);
	workEnded('review', true);
	workEnded('finished', true);
	expect(cues()).toEqual(['item']);
	workEnded('attention', true);
	expect(cues()).toEqual(['item', 'failure']);
	vi.advanceTimersByTime(10_000);
	workEnded('finished', true);
	expect(cues()).toEqual(['item', 'failure', 'success']);
});

test('leaving again soon after coming back is a new batch', async () => {
	const { workEnded, back } = await work();
	workEnded('finished', true);
	audio.studioInUse.mockReturnValue(true);
	back();
	audio.studioInUse.mockReturnValue(false);
	workEnded('finished', true);
	expect(audio.playAudioCue).toHaveBeenCalledTimes(2);
});
