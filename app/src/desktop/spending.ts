import { writable } from 'svelte/store';
import { sha256 } from '../lib/image/hash.ts';
import { invoke, type DesktopRendererBuild } from './native.ts';
import { GRANT_DURATION_MS, type Grant } from '../studio/automation/paid/ledger.ts';
import type { JobRec } from '../lib/pixellab/queue.ts';
import { creditChargeGens } from '../lib/pixellab/plans.ts';
import type { ClientPreferences } from '../studio/automation/callContext.ts';
import type { ChatReply } from '../studio/automation/confirmRequest.ts';

export type SpendingAudit =
	| {
			kind: 'auto' | 'manual' | 'host' | 'chat';
			at: number;
			client: string;
			maximum: number;
			used: number;
			/** Confirmed in chat: the user's reply as the AI app reported it. */
			reply?: string;
	  }
	| { kind: 'settings'; at: number; enabled: boolean; limit: number };

export interface SpendingStatus {
	enabled: boolean;
	limit: number;
	usedToday: number;
	approvedToday: number;
	/** Generations a day AI apps may approve in their own UI; 0 keeps every spending approval in PixelDoll. */
	hostLimit: number;
	hostUsedToday: number;
	audit: SpendingAudit[];
	/** AI apps that asked a question: whether each asks in its own UI, whether it may confirm in chat, and which
	 *  tools it lists (automatic follows the app's launch argument and name). */
	clients: {
		name: string;
		answerInAiApp: boolean;
		confirmInChat: boolean;
		/** `auto`, or a profile the site defines (`ToolProfile`); the shell stores any name and lists the site's default
		 *  for one the catalog no longer defines. */
		profile: string;
		/** What Automatic resolved to when this AI app last listed tools, once it has. */
		automatic?: string;
	}[];
	chat: ClientPreferences['chat'];
	/** Questions an AI app cannot show are also posted as system notifications. */
	notify: boolean;
}

async function withSpendingBridge() {
	const build = await invoke<DesktopRendererBuild>('desktop_build');
	if (!build.rendererGeneration)
		throw new Error('PixelDoll could not identify the current Studio page.');
	const rendererGeneration = build.rendererGeneration;
	return <T>(action: object, session?: string) =>
		invoke<T>('desktop_spending', { action, session, rendererGeneration });
}

export const spendingChanged = writable(0);
let incompleteDay: string | undefined;

export function markSpendingAuditIncomplete() {
	incompleteDay = new Date().toDateString();
}

export function completeApprovedTotal(total: number) {
	return incompleteDay === new Date().toDateString() ? undefined : total;
}

const changed = <T>(value: T) => {
	spendingChanged.update((revision) => revision + 1);
	return value;
};

export async function spendingStatus() {
	const bridge = await withSpendingBridge();
	return bridge<SpendingStatus>({ kind: 'status' });
}

/** The owner's choices for the AI app named `client`. A new name is listed in Settings with the defaults: answer in
 *  the AI app, no chat confirmation. */
export async function clientPreferences(client: string) {
	const bridge = await withSpendingBridge();
	return bridge<ClientPreferences>({ kind: 'client', name: client });
}

let reset: Promise<void> | undefined;
let lastResetRevision = 0;
let resetRequested = { revision: 0, key: '' };

async function credentialFingerprint(key: string) {
	const saltKey = 'pixeldoll.desktopSpendingSalt';
	const salt = localStorage.getItem(saltKey) ?? crypto.randomUUID();
	localStorage.setItem(saltKey, salt);
	return sha256(`pixelDoll:spending:${salt}:${key}`);
}

export function resetSpendingForCredential(revision: number, key: string) {
	if (revision > resetRequested.revision) resetRequested = { revision, key };
	if (lastResetRevision >= resetRequested.revision) return;
	if (!reset) {
		reset = (async () => {
			const bridge = await withSpendingBridge();
			while (lastResetRevision < resetRequested.revision) {
				const { revision, key } = resetRequested;
				const credential = key ? await credentialFingerprint(key) : undefined;
				await bridge({ kind: 'reset', credential }).then(changed);
				lastResetRevision = revision;
			}
		})().finally(() => {
			reset = undefined;
		});
	}
	return reset;
}

export async function requestSpending(
	session: string,
	id: string,
	maximum: number,
	client: string,
	revision: number,
	key: string,
	signal: AbortSignal
) {
	const bridge = await withSpendingBridge();
	await resetSpendingForCredential(revision, key);
	const credential = await credentialFingerprint(key);
	if (signal.aborted) return;
	const result = await bridge<Omit<SpendingStatus, 'audit' | 'clients'> & { automatic: boolean }>(
		{ kind: 'request', id, maximum, client, credential },
		session
	);
	if (result.automatic) changed(result);
	return {
		result,
		/** `host`: the AI app's answered question, when the user approved there. `chat`: what the AI app reported when it
		 *  confirmed in chat. */
		approve: (limit?: number, host?: string, chat?: ChatReply) =>
			bridge<{ policySaved: boolean }>({ kind: 'manual', id, limit, host, chat }, session).then(
				changed,
				(error) => {
					if (
						error !== 'spending_invalid_request' &&
						error !== 'spending_approval_expired' &&
						error !== 'spending_host_limit' &&
						error !== 'spending_chat_limit'
					)
						markSpendingAuditIncomplete();
					throw error;
				}
			),
		cancel: () => bridge({ kind: 'cancel', id }, session),
		verify: () =>
			bridge({ kind: 'verify', id }, session).then(
				() => true,
				() => false
			),
		settle: (used: number) => bridge({ kind: 'settle', id, used }, session).then(changed)
	};
}

export type SpendingRequest = NonNullable<Awaited<ReturnType<typeof requestSpending>>>;

/** Only release the unused part after admission has closed and every in-flight operation has a known bound. */
export class AutomaticGrant {
	#closed = false;
	get closed() {
		return this.#closed;
	}
	#settled = false;
	#active = 0;
	#used = 0;
	#timer: ReturnType<typeof setTimeout>;
	constructor(
		readonly request: SpendingRequest,
		readonly grant: Grant
	) {
		this.#timer = setTimeout(() => this.close(), GRANT_DURATION_MS);
	}

	verify = async () => {
		if (this.#closed) return false;
		const allowed = await this.request.verify();
		if (!allowed) this.close();
		return !this.#closed && allowed;
	};

	begin() {
		if (this.#closed) return;
		this.#active++;
		let finished = false;
		return (used = 0) => {
			if (finished) return;
			finished = true;
			this.#active--;
			if (used > 0) this.#used += Math.ceil(used * 100 - 1e-9);
			this.#settle();
		};
	}

	close() {
		if (this.#closed) return;
		this.#closed = true;
		clearTimeout(this.#timer);
		this.#settle();
	}

	#settle() {
		if (!this.#closed || this.#active || this.#settled) return;
		this.#settled = true;
		void this.request
			.settle(Math.min(this.grant.limit, this.#used) / 100)
			.catch((error) =>
				console.warn(
					'PixelDoll kept the reservation because AI spending could not be settled.',
					error
				)
			);
	}
}

export function chargedForOperation(maximum: number, postCount: number, jobs: readonly JobRec[]) {
	if (!postCount) return 0;
	const submitted = jobs.filter((job) => job.method === 'POST' && job.submittedAt != null);
	if (
		submitted.length !== postCount ||
		submitted.some(
			(job) =>
				job.costUnknown ||
				!['done', 'failed', 'canceled'].includes(job.state) ||
				(job.state !== 'done' && job.gens === 0 && job.usd === 0 && !job.paidRefusal)
		)
	)
		return maximum;
	// Amounts exchanged with the durable ledger are exact hundredths. Work paid with USD credits reports no generations, so
	// its charge counts at the rates its quote used.
	const used = submitted.reduce(
		(total, job) => total + job.gens + (job.usd ? creditChargeGens(job.usd, job.endpoint) : 0),
		0
	);
	return used === 0 ? 0 : Math.min(maximum, Math.ceil(used * 100 - 1e-9) / 100);
}
