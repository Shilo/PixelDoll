const handoffTimeout = 6_000;

export interface TabHandoffRequest {
	owner: string;
	requester: string;
	id: string;
}

interface Grant extends TabHandoffRequest {
	until: number;
}

export function isTabHandoffRequest(value: unknown): value is TabHandoffRequest {
	if (!value || typeof value !== 'object') return false;
	const { owner, requester, id } = value as Partial<TabHandoffRequest>;
	return [owner, requester, id].every(
		(part) => typeof part === 'string' && /^[0-9a-f-]{36}$/.test(part)
	);
}

const key = (name: string) => `${name}:management-handoff`;
const requestKey = (name: string, id: string) => `${key(name)}:${id}`;

export function publishTabHandoff(name: string, request: TabHandoffRequest): boolean {
	try {
		localStorage.setItem(
			requestKey(name, request.id),
			JSON.stringify({ ...request, until: Date.now() + handoffTimeout })
		);
		return true;
	} catch (error) {
		console.warn('Could not request a tab handoff.', error);
		return false;
	}
}

function unexpired(until: number): boolean {
	const left = until - Date.now();
	return left > 0 && left <= handoffTimeout;
}

function requested(name: string, { id, owner, requester }: TabHandoffRequest): boolean {
	const saved = JSON.parse(localStorage.getItem(requestKey(name, id)) ?? 'null') as Grant | null;
	return (
		!!saved && saved.owner === owner && saved.requester === requester && unexpired(saved.until)
	);
}

/** The owner publishes this while holding the queue lock. It contains only ephemeral IDs, never credentials. */
export function grantTabHandoff(name: string, request: TabHandoffRequest): boolean {
	try {
		if (!requested(name, request)) return false;
		const { owner, requester, id } = request;
		localStorage.setItem(
			key(name),
			JSON.stringify({ owner, requester, id, until: Date.now() + handoffTimeout })
		);
		return true;
	} catch (error) {
		console.warn('Could not publish a tab handoff.', error);
		return false;
	}
}

export function tabHandoffGrant(name: string): Grant | undefined {
	try {
		const raw = localStorage.getItem(key(name));
		if (!raw) return;
		const grant: unknown = JSON.parse(raw);
		if (!isTabHandoffRequest(grant) || !('until' in grant) || typeof grant.until !== 'number')
			return;
		if (unexpired(grant.until) && requested(name, grant)) return grant as Grant;
	} catch (error) {
		console.warn('Could not read a tab handoff.', error);
	}
}

export function clearTabHandoff(name: string, id: string): void {
	try {
		if (tabHandoffGrant(name)?.id === id) localStorage.removeItem(key(name));
	} catch (error) {
		console.warn('Could not clear a tab handoff.', error);
	}
}

export function cancelTabHandoff(name: string, id: string): void {
	try {
		localStorage.removeItem(requestKey(name, id));
	} catch (error) {
		console.warn('Could not cancel a tab handoff.', error);
	}
}
