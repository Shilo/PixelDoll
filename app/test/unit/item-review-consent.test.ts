import { beforeEach, expect, test, vi } from 'vitest';
import type { Item, ItemQa, Manifest } from '../../src/lib/store/manifest.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { slotOf } from '../../src/lib/items/items.ts';
import { acceptItemReview, keepableWithout } from '../../src/lib/items/run.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';

const state = vi.hoisted(() => ({
	record: null as StoredProject | null,
	saved: null as Item | null,
	changedAtSave: false,
	imageWrites: -1,
	enqueue: vi.fn()
}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	queue: {
		subscribe: (cb: (s: { jobs: [] }) => void) => {
			cb({ jobs: [] });
			return () => {};
		},
		enqueue: state.enqueue
	}
}));
vi.mock('../../src/lib/store/project.ts', () => ({
	loadProject: async () => ({
		rec: structuredClone(state.record!),
		project: { manifest: structuredClone(state.record!.manifest), images: new Map() }
	}),
	saveItem: async (
		_id: string,
		item: Item,
		images: Map<string, unknown>,
		_slots: unknown,
		check: (rec: StoredProject) => void
	) => {
		if (state.changedAtSave) state.record!.manifest.items[0].qa!.maxPaletteDist++;
		check(state.record!);
		state.saved = structuredClone(item);
		state.imageWrites = images.size;
	}
}));

function artwork(): Item {
	const summary = {
		minKeyKept: 1,
		maxKeyOutside: 0,
		minAreaRatio: 0.3,
		maxAreaCV: 0.2,
		maxPaletteDist: 0,
		clipPx: 0,
		footwearReviewFrames: 1,
		status: 'warn' as const
	};
	const qa: ItemQa = { ...summary, rerolls: 0, cells: {}, clips: { 'walk/south': { ...summary } } };
	return {
		id: 'hat',
		name: 'Hat',
		slot: 'head',
		prompt: 'a hat',
		status: 'accepted',
		mirror: 'generate',
		baseHash: 'sha256:body',
		materials: [],
		provenance: [],
		designWarnings: ['D1 reviewable appearance'],
		qa,
		layers: [{ id: 'main', role: 'fg', z: 100, cells: { walk: { south: ['sha256:art'] } } }]
	};
}
beforeEach(() => {
	const item = artwork();
	const manifest: Manifest = {
		format: CURRENT_FORMAT,
		app: 'test',
		name: 'Test',
		items: [item],
		materials: [],
		slots: [slotOf('head')],
		presets: [],
		rig: {
			baseItem: 'base',
			baseHash: item.baseHash,
			cell: { w: 64, h: 64 },
			pivot: { x: 32, y: 63 },
			directions: [{ id: 'south' }],
			animations: []
		}
	};
	state.record = { id: 'character', savedAt: '', origin: 'studio', manifest };
	state.saved = null;
	state.changedAtSave = false;
	state.imageWrites = -1;
	state.enqueue.mockClear();
});

test('explicit acceptance acknowledges checks while preserving all artwork and warning evidence, with no API call', async () => {
	const reviewed = structuredClone(state.record!.manifest.items[0]);
	await acceptItemReview('character', reviewed.id, reviewed);
	expect(state.enqueue).not.toHaveBeenCalled();
	expect(state.imageWrites).toBe(0);
	expect(state.saved!.qa!.status).toBe('accepted');
	expect(state.saved!.qa!.clips!['walk/south'].status).toBe('accepted');
	expect(state.saved!.layers).toEqual(reviewed.layers);
	expect(state.saved!.designWarnings).toEqual(reviewed.designWarnings);
	expect(state.saved!.qa!.footwearReviewFrames).toBe(1);
	expect(state.saved!.qa!.minAreaRatio).toBe(0.3);
	expect(state.saved!.provenance).toEqual(reviewed.provenance);
	expect(reviewed.qa!.status).toBe('warn');
});

test('held raw-pixel observations survive explicit acceptance and serialized storage without paid work', async () => {
	const current = state.record!.manifest.items[0];
	current.slot = 'main_hand';
	current.qa!.rawKeyReviewFrames = 1;
	current.qa!.clips!['walk/south'].rawKeyReviewFrames = 1;
	current.qa!.cells['walk/south/0'] = {
		route: 'posed',
		area: 4,
		rawKeyOutside: {
			pixels: 2,
			bounds: { x: 43, y: 25, w: 2, h: 1 },
			space: 'raw-output-cell',
			nearestWristPx: 2
		}
	};
	const reviewed = structuredClone(current);
	await acceptItemReview('character', current.id, reviewed);
	const loaded = JSON.parse(JSON.stringify(state.saved)) as Item;
	expect(loaded.qa).toMatchObject({
		status: 'accepted',
		rawKeyReviewFrames: 1,
		clips: { 'walk/south': { status: 'accepted', rawKeyReviewFrames: 1 } }
	});
	expect(loaded.qa!.cells['walk/south/0']).toEqual(reviewed.qa!.cells['walk/south/0']);
	expect(state.enqueue).not.toHaveBeenCalled();
	expect(state.imageWrites).toBe(0);
	expect(loaded.layers).toEqual(reviewed.layers);
});

test.each(['item', 'body', 'missing'] as const)(
	'a stale %s cannot be accepted from an older review',
	async (change) => {
		const reviewed = structuredClone(state.record!.manifest.items[0]);
		if (change === 'item') state.record!.manifest.items[0].qa!.maxPaletteDist++;
		if (change === 'body') state.record!.manifest.rig.baseHash = 'sha256:changed';
		if (change === 'missing') state.record!.manifest.items.splice(0);
		await expect(acceptItemReview('character', reviewed.id, reviewed)).rejects.toMatchObject({
			message: 'This item or its checks changed. Reopen it before accepting its current artwork.',
			translation: { key: 'itemRoute.errors.reviewChanged' }
		});
		expect(state.saved).toBeNull();
		expect(state.enqueue).not.toHaveBeenCalled();
	}
);

test('colors derived on open and outfit rules saved meanwhile neither refuse nor revert the acceptance', async () => {
	// An edited copy is saved without colors; the Studio derives them in memory on open, so the review carries them.
	const stored = state.record!.manifest.items[0];
	stored.materials = [];
	const reviewed = { ...structuredClone(stored), materials: ['hat_1'], hides: ['hair'] };
	stored.follow = 'turn';
	stored.untucks = ['hair'];
	stored.keepInHand = true;
	await acceptItemReview('character', reviewed.id, reviewed);
	expect(state.saved!.qa!.status).toBe('accepted');
	expect(state.saved!.materials).toEqual([]);
	expect(state.saved!.hides).toBeUndefined();
	expect(state.saved!.follow).toBe('turn');
	expect(state.saved!.untucks).toEqual(['hair']);
	expect(state.saved!.keepInHand).toBe(true);
});

test('an edit racing the atomic save cannot accept a newer set of warnings', async () => {
	const reviewed = structuredClone(state.record!.manifest.items[0]);
	state.changedAtSave = true;
	await expect(acceptItemReview('character', reviewed.id, reviewed)).rejects.toMatchObject({
		message: 'This item or its checks changed. Reopen it before accepting its current artwork.',
		translation: { key: 'itemRoute.errors.reviewChanged' }
	});
	expect(state.saved).toBeNull();
	expect(state.imageWrites).toBe(-1);
	expect(state.enqueue).not.toHaveBeenCalled();
});

test('an item with missing moves is kept without them: only its complete moves stay, nothing is added', async () => {
	const m = state.record!.manifest,
		hat = m.items[0];
	m.rig.animations = [
		{ id: 'walk', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] },
		{ id: 'idle', cells: 2, loop: true, frames: [0, 1].map((cell) => ({ cell, ms: 100 })) }
	];
	m.items.push({
		...structuredClone(hat),
		id: 'base',
		slot: 'body',
		layers: [
			{
				id: 'main',
				role: 'fg',
				z: 0,
				cells: { walk: { south: ['sha256:b0'] }, idle: { south: ['sha256:b1', 'sha256:b2'] } }
			}
		]
	});
	// The hat has walk complete but only the first idle frame: worn in idle it would flicker in and out.
	hat.layers[0].cells!.idle = { south: ['sha256:i0', null] };
	hat.coverage = ['walk/south/0', 'idle/south/0'];
	hat.qa!.clips['idle/south'] = { ...hat.qa!.clips['walk/south'] };
	hat.qa!.cells['idle/south/0'] = { route: 'posed', area: 3 };
	hat.pending = ['idle/south/1'];
	hat.qa!.inherited = { clips: ['walk/south', 'idle/south'] };
	const reviewed = structuredClone(hat);
	// consent covers exactly the reviewed gaps
	await expect(acceptItemReview('character', hat.id, reviewed, ['walk'])).rejects.toMatchObject({
		translation: { key: 'itemRoute.errors.reviewChanged' }
	});
	await acceptItemReview('character', hat.id, reviewed, ['idle']);
	expect(state.saved!.layers[0].cells).toEqual({ walk: { south: ['sha256:art'] } });
	expect(state.saved!.coverage).toEqual(['walk/south/0']);
	expect(Object.keys(state.saved!.qa!.clips)).toEqual(['walk/south']);
	expect(state.saved!.qa!.cells['idle/south/0']).toBeUndefined();
	expect(state.saved!.qa!.status).toBe('accepted');
	// every row scoped to the dropped move goes (retainItemMoves), including pending cells and inherited checks
	expect(state.saved!.pending).toEqual([]);
	expect(state.saved!.qa!.inherited?.clips).toEqual(['walk/south']);
	expect(state.imageWrites).toBe(0);
	expect(state.enqueue).not.toHaveBeenCalled();
});

test.each(['standing', 'anchor'] as const)(
	'an item missing frames in its %s move is never kept without it: only the paid redraw remains',
	async (kind) => {
		const m = state.record!.manifest,
			hat = m.items[0];
		m.rig.animations = [{ id: 'idle', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] }];
		m.items.push({
			...structuredClone(hat),
			id: 'base',
			slot: 'body',
			layers: [{ id: 'main', role: 'fg', z: 0, cells: { idle: { south: ['sha256:b1'] } } }]
		});
		hat.coverage = [];
		if (kind === 'standing') hat.standing = 'idle';
		else hat.anchorCell = 'idle/south/0';
		const reviewed = structuredClone(hat);
		await expect(acceptItemReview('character', hat.id, reviewed, ['idle'])).rejects.toMatchObject({
			translation: { key: 'itemRoute.errors.keepWithoutStanding' }
		});
		expect(state.saved).toBeNull();
	}
);

test('an item with frames only in the moves it is missing frames in is not offered a keep that leaves nothing', async () => {
	const m = state.record!.manifest,
		hat = m.items[0];
	m.rig.animations = [
		{ id: 'walk', cells: 2, loop: true, frames: [0, 1].map((cell) => ({ cell, ms: 100 })) }
	];
	m.items.push({
		...structuredClone(hat),
		id: 'base',
		slot: 'body',
		layers: [
			{ id: 'main', role: 'fg', z: 0, cells: { walk: { south: ['sha256:b0', 'sha256:b1'] } } }
		]
	});
	hat.layers[0].cells!.walk = { south: ['sha256:art', null] };
	hat.coverage = ['walk/south/0'];
	const reviewed = structuredClone(hat);
	expect(keepableWithout(m, hat, ['walk'])).toBe(false);
	// Says why in its own words, not that the item changed under the user.
	await expect(acceptItemReview('character', hat.id, reviewed, ['walk'])).rejects.toMatchObject({
		translation: { key: 'itemRoute.errors.keepWithoutNothingLeft' }
	});
	expect(state.saved).toBeNull();
});

test('free accepts wait only for work on this character that changes the item or its rig', async () => {
	const { itemAcceptWaits } = await import('../../src/studio/model.ts');
	const idle = { spec: null, projectId: '', done: false, error: '' },
		noSetup = { spec: null, done: false, error: '' };
	const move = (
		projectId: string,
		items: string[],
		error = '',
		kind: { itemsOnly?: boolean; measureItemJoints?: boolean } = {}
	) => ({ spec: { id: 'walk', items, ...kind }, projectId, done: false, error });
	expect(itemAcceptWaits('hat', 'character', idle, noSetup)).toBeUndefined();
	// A stopped move on another character, or one here for other items, never blocks the free accept.
	expect(
		itemAcceptWaits('hat', 'character', move('other', ['hat'], 'stopped'), noSetup)
	).toBeUndefined();
	expect(
		itemAcceptWaits('hat', 'character', move('character', [], 'stopped'), noSetup)
	).toBeUndefined();
	// Dead Zone report 3c: an items-only fit of other items writes only those items, so Keep works meanwhile.
	expect(
		itemAcceptWaits(
			'hat',
			'character',
			move('character', ['coat'], '', { itemsOnly: true }),
			noSetup
		)
	).toBeUndefined();
	// A stopped move whose review involves the item, a body move or joint measurement here, a fit of this item or a running
	// setup here waits, and says which.
	expect(
		itemAcceptWaits('hat', 'character', move('character', ['hat'], 'stopped'), noSetup)
	).toEqual({ move: 'walk', stopped: true });
	expect(itemAcceptWaits('hat', 'character', move('character', []), noSetup)).toEqual({
		move: 'walk',
		stopped: false
	});
	expect(
		itemAcceptWaits(
			'hat',
			'character',
			move('character', ['coat'], '', { itemsOnly: true, measureItemJoints: true }),
			noSetup
		)
	).toEqual({ move: 'walk', stopped: false });
	expect(
		itemAcceptWaits(
			'hat',
			'character',
			move('character', ['hat'], '', { itemsOnly: true }),
			noSetup
		)
	).toEqual({ move: 'walk', stopped: false });
	expect(
		itemAcceptWaits('hat', 'character', idle, {
			spec: { projectId: 'character' },
			done: false,
			error: ''
		})
	).toEqual({ setup: true });
	expect(
		itemAcceptWaits('hat', 'character', idle, {
			spec: { projectId: 'character' },
			done: false,
			error: 'stopped'
		})
	).toBeUndefined();
});

test('an item that names no standing move is never kept without the rig standing move', async () => {
	const { keepWithoutRefusal } = await import('../../src/lib/items/run.ts');
	const m = state.record!.manifest,
		hat = m.items[0];
	// Default is the rig's standing move; the hat has frames there and in walk, and names no standing move of its own.
	m.rig.animations = [
		{ id: 'default', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] },
		{ id: 'walk', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] }
	];
	hat.layers[0].cells!.default = { south: ['sha256:art'] };
	delete hat.standing;
	expect(keepWithoutRefusal(m, hat, ['default'])?.translation.key).toBe(
		'itemRoute.errors.keepWithoutStanding'
	);
	expect(keepWithoutRefusal(m, hat, ['walk'])).toBeUndefined();
});
