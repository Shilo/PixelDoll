import { expect, test, vi } from 'vitest';
import type { Json } from '../../src/studio/automation/contract.ts';
import type { Kind } from '../../src/studio/automation/paid/ledger.ts';
import { modelGuidance } from '../../src/studio/automation/paid/modelGuidance.ts';

vi.mock('../../src/lib/app.svelte.ts', () => ({ app: { balance: undefined } }));

test.each<{ kind: Kind; price: Record<string, Json>; models: string[] }>([
	{ kind: 'character', price: {}, models: ['V3'] },
	{ kind: 'character', price: { model: 'pro-flash' }, models: ['Pro Flash'] },
	{ kind: 'setup', price: {}, models: ['V3', 'Estimate Skeleton'] },
	{ kind: 'setup', price: { reconnect: true, framesForMeasurement: 0 }, models: ['V3'] },
	{ kind: 'item', price: { model: 'pro' }, models: ['Pro', 'Skeleton V3', 'Inpaint V3'] },
	{ kind: 'move', price: { model: 'pixminimax' }, models: ['PixMiniMax'] },
	{
		kind: 'equipment',
		price: { methods: ['skeleton', 'grid', 'sheet'] },
		models: ['Skeleton V3', 'Inpaint V3', 'Pro']
	},
	{ kind: 'equipment', price: { fix: 'repair', methods: ['masked'] }, models: ['Inpaint V3'] },
	{ kind: 'equipment', price: { fix: 'redraw', methods: ['masked'] }, models: ['Pro'] },
	{
		kind: 'variation',
		price: { model: 'automatic', endpoint: '/inpaint-v3' },
		models: ['Automatic', 'Inpaint V3']
	},
	{
		kind: 'variation',
		price: { model: 'pro-flash', endpoint: '/edit-image-pro-flash' },
		models: ['Pro Flash']
	},
	{ kind: 'variation', price: { model: 'pro', endpoint: '/edit-animation-v2' }, models: ['Pro'] },
	{ kind: 'variationFinish', price: {}, models: ['Pro'] }
])('explains the priced routes for $kind', ({ kind, price, models }) => {
	const snapshot = structuredClone(price);
	const guide = modelGuidance(kind, price, false, { modelFitRoutes: ['skeleton', 'grid'] });
	expect(guide.intent).not.toBe('');
	const routes = [
		...('choice' in guide && guide.choice ? [guide.choice.model] : []),
		...('resolvedModel' in guide && guide.resolvedModel ? [guide.resolvedModel] : []),
		...('routes' in guide && guide.routes ? guide.routes.map(({ model }) => model) : []),
		...('fit' in guide && guide.fit ? guide.fit.map(({ model }) => model) : [])
	];
	expect([...new Set(routes)]).toEqual(models);
	expect(price).toEqual(snapshot);
});

test('every dry run says it submits nothing, names remote checks and lists Studio-only work', () => {
	const kinds: Kind[] = ['character', 'setup', 'item', 'move', 'equipment', 'variation'];
	for (const kind of kinds) {
		const guide = modelGuidance(kind, {}, false, {});
		expect(guide.dryRun).toEqual({
			submitsGeneration: false,
			remoteVerification: null,
			text: 'This dry run submitted no generation and spent no credits.'
		});
		expect(guide.studioOnly.join(' ')).toMatch(/State generation.*Frame editing/);
		expect(guide.studioOnly.join(' ')).not.toMatch(/models other than V3/);
	}
	const linked = modelGuidance('move', {}, false, {
		remoteVerification: 'It read the linked PixelLab character with free GET requests.',
		modelOptions: [
			{ id: 'v3', generations: 4 },
			{ id: 'pixminimax', eligible: false }
		]
	});
	expect(linked.dryRun.text).toMatch(/no generation.*free GET/);
	expect(linked.options).toEqual([
		// No balance means an unknown plan: no guessed USD.
		{ id: 'v3', generations: 4, usdBasis: 'unknown' },
		{ id: 'pixminimax', eligible: false }
	]);
});
