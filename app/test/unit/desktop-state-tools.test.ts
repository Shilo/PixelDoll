import { beforeEach, expect, test, vi } from 'vitest';
import { makeImg } from '../../src/lib/image/png.ts';
import { LocalizedError } from '../../src/lib/message.ts';

const fixture = vi.hoisted(() => {
	// Runes of the Studio modules stateGeneration imports; no reactivity is under test.
	const identity = <T>(value: T) => value;
	Object.assign(globalThis, {
		$state: Object.assign(identity, { raw: identity, snapshot: identity }),
		$derived: Object.assign(identity, { by: () => undefined })
	});
	return {
		review: null as unknown,
		continuable: false,
		save: vi.fn(async (_review: unknown) => {}),
		fitting: vi.fn()
	};
});
const characterId = 'rig-state';
const attempt = { id: 'angry', token: 'attempt', scope: 'paid:state' };

vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: { id: 'rig-state' },
	setupWorkBlock: () => undefined,
	openingProjectId: () => undefined,
	store: { project: {} }
}));
vi.mock('../../src/lib/store/db.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/db.ts')>()),
	get: async () => ({})
}));
vi.mock('../../src/lib/app.svelte.ts', () => ({
	app: { key: '', keyRejected: false },
	getKeyRevision: () => 0
}));
vi.mock('../../src/lib/store/project.ts', () => ({
	loadProject: async () => ({ project: { manifest: { rig: { animations: [] } } } })
}));
vi.mock('../../src/studio/stateRecovery.ts', () => ({ stateAttempts: () => [attempt] }));
vi.mock('../../src/studio/stateJointFit.ts', () => ({ stateJointFitTarget: async () => null }));
vi.mock('../../src/studio/stateJobs.svelte.ts', () => ({ refreshStateAttempts: async () => {} }));
vi.mock('../../src/studio/stateGenerationSource.ts', () => ({ stateGenerationSource: () => null }));
vi.mock('../../src/studio/automation/activity.ts', async (original) => ({
	...(await original<typeof import('../../src/studio/automation/activity.ts')>()),
	ready: async () => {}
}));
vi.mock('../../src/studio/automation/paid/index.ts', () => ({
	requireDraftOwner: async () => {},
	startReviewedFit: fixture.fitting
}));
vi.mock('../../src/studio/stateGeneration.ts', async (original) => ({
	...(await original<typeof import('../../src/studio/stateGeneration.ts')>()),
	pendingState: async () => {
		if (fixture.review instanceof Error) throw fixture.review;
		return structuredClone(fixture.review);
	},
	hasStateContinuation: async () => fixture.continuable,
	saveState: fixture.save
}));

const { stateTools } = await import('../../src/studio/automation/stateTools.ts');
const signal = () => new AbortController().signal;
const grounded = makeImg(4, 4);
const drawn = makeImg(4, 4);
drawn.data[3] = 255;

function review(missing: Record<string, string[]> = {}) {
	return {
		token: attempt.token,
		views: [{ direction: 'south', image: grounded }],
		missing: Object.values(missing).flat(),
		unfetched: missing.unfetched ?? [],
		canceled: missing.canceled ?? [],
		unmade: missing.unmade ?? [],
		ungrounded: { south: drawn },
		source: { clip: 'default', frame: 0 }
	};
}
async function candidateId() {
	const { data } = await stateTools.review_new_state(
		{ characterId, stateId: attempt.id },
		signal(),
		'client'
	);
	return (data as { candidateId: string }).candidateId;
}
const accept = async (extra: Record<string, unknown> = {}) =>
	stateTools.accept_new_state(
		{ characterId, stateId: attempt.id, candidateId: await candidateId(), ...extra },
		signal(),
		'client'
	);

beforeEach(() => {
	fixture.save.mockClear();
	fixture.fitting.mockReset();
});

test('saving gives up views that could still come back only with withoutViews', async () => {
	fixture.review = review({ unfetched: ['east'] });
	const { data } = await stateTools.review_new_state(
		{ characterId, stateId: attempt.id },
		signal(),
		'client'
	);
	expect(data).toMatchObject({ unfetched: ['east'], savesWithoutViews: true });
	await expect(accept()).rejects.toMatchObject({ code: 'invalid', message: /withoutViews/ });
	expect(fixture.save).not.toHaveBeenCalled();
	await expect(accept({ withoutViews: true })).resolves.toMatchObject({
		data: { saved: true, dropped: ['east'] }
	});
	expect(fixture.save).toHaveBeenCalledOnce();
});

test('a State whose finished views cannot be used points to what can still be done', async () => {
	const read = () =>
		stateTools.review_new_state({ characterId, stateId: attempt.id }, signal(), 'client');
	fixture.review = new LocalizedError('Still running.', 'stateGeneration.unfinished');
	await expect(read()).rejects.toMatchObject({ code: 'not_ready', message: /get_activity/ });
	fixture.review = new LocalizedError('Nothing usable came back.', 'stateGeneration.invalidResult');
	await expect(read()).rejects.toMatchObject({ code: 'not_ready', message: /delete_result/ });
	fixture.review = new LocalizedError('Offline.', 'stateGeneration.undownloaded');
	await expect(read()).rejects.toMatchObject({
		code: 'not_ready',
		message: /call review_new_state again/
	});
	fixture.continuable = true;
	await expect(read()).rejects.toMatchObject({
		code: 'not_ready',
		message: expect.stringMatching(/continue_state.*delete_result/)
	});
	fixture.continuable = false;
});

test('grounded false saves the facings as PixelLab placed them', async () => {
	fixture.review = review();
	await accept();
	expect(fixture.save.mock.lastCall?.[0]).toMatchObject({ views: [{ image: grounded }] });
	await expect(accept({ grounded: false })).resolves.toMatchObject({ data: { grounded: false } });
	expect(fixture.save.mock.lastCall?.[0]).toMatchObject({ views: [{ image: drawn }] });
});

test('keeping a State starts the approved joint fit after the State saves', async () => {
	fixture.review = review();
	const fitting = { started: true, activityId: 'paid:joints' };
	fixture.fitting.mockResolvedValueOnce(fitting);
	await expect(accept()).resolves.toMatchObject({ data: { saved: true, fitting } });
	expect(fixture.fitting).toHaveBeenCalledWith(
		attempt.scope,
		'stateFit',
		{ characterId, stateId: attempt.id },
		expect.anything(),
		'client',
		undefined
	);
	expect(fixture.save.mock.invocationCallOrder[0]).toBeLessThan(
		fixture.fitting.mock.invocationCallOrder[0]
	);
});
