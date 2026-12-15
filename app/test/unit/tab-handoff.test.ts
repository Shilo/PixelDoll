import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	cancelTabHandoff,
	clearTabHandoff,
	grantTabHandoff,
	publishTabHandoff,
	tabHandoffGrant
} from '../../src/lib/pixellab/tab-handoff.ts';

const name = 'synthetic-queue';
const request = {
	owner: '00000000-0000-0000-0000-000000000001',
	requester: '00000000-0000-0000-0000-000000000002',
	id: '00000000-0000-0000-0000-000000000003'
};

describe('targeted queue handoff', () => {
	beforeEach(() => {
		const values = new Map<string, string>();
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => values.get(key) ?? null,
			setItem: (key: string, value: string) => values.set(key, value),
			removeItem: (key: string) => values.delete(key)
		});
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-11-30T00:00:00Z'));
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('only grants a live request addressed to the named owner', () => {
		expect(grantTabHandoff(name, request)).toBe(false);
		expect(publishTabHandoff(name, request)).toBe(true);
		expect(grantTabHandoff(name, { ...request, owner: request.requester })).toBe(false);
		expect(grantTabHandoff(name, request)).toBe(true);
		expect(tabHandoffGrant(name)).toMatchObject(request);
		expect(tabHandoffGrant('another-queue')).toBeUndefined();
		clearTabHandoff(name, request.owner);
		expect(tabHandoffGrant(name)).toMatchObject(request);
		clearTabHandoff(name, request.id);
		expect(tabHandoffGrant(name)).toBeUndefined();
	});

	it('abandons the grant as soon as the request is canceled or expires', () => {
		publishTabHandoff(name, request);
		expect(grantTabHandoff(name, request)).toBe(true);
		cancelTabHandoff(name, request.id);
		expect(tabHandoffGrant(name)).toBeUndefined();
		expect(grantTabHandoff(name, request)).toBe(false);
		publishTabHandoff(name, request);
		expect(grantTabHandoff(name, request)).toBe(true);
		vi.advanceTimersByTime(6_001);
		expect(tabHandoffGrant(name)).toBeUndefined();
		expect(grantTabHandoff(name, request)).toBe(false);
	});
});
