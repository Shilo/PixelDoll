import { expect, test } from 'vitest';
import type { Json } from '../../src/studio/automation/contract.ts';
import type { Kind } from '../../src/studio/automation/paid/ledger.ts';
import { modelGuidance } from '../../src/studio/automation/paid/modelGuidance.ts';

test.each<{ kind: Kind; price: Record<string, Json>; models: string[] }>([
	{ kind: 'character', price: {}, models: ['V3'] },
	{ kind: 'setup', price: {}, models: ['V3', 'Estimate Skeleton'] },
	{ kind: 'setup', price: { reconnect: true, framesForMeasurement: 0 }, models: ['V3'] },
	{ kind: 'item', price: { model: 'pro' }, models: ['Pro', 'Skeleton V3', 'Inpaint V3'] },
	{ kind: 'move', price: { model: 'pixminimax' }, models: ['PixMiniMax'] },
	{
		kind: 'equipment',
		price: { methods: ['skeleton', 'grid', 'sheet'] },
		models: ['Skeleton V3', 'Inpaint V3', 'Pro']
	},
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
