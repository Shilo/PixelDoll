import { t } from 'svelte-whisper/svelte';
import { displayError, displayNestedMessage } from '../lib/i18n.ts';
import { errorKey, message, type Message } from '../lib/message.ts';
import { queue, studioQueueLock } from '../lib/pixellab/queue.ts';
import { storageDeletionLock, storagePresenceLock } from '../lib/store/db.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';

const presence = 'pixeldoll-studio-title:';
// Older tabs assume every UUID they see under the original prefix is printed in the title.
const numberedPresence = `${presence}v2:`;
const numberLock = 'pixeldoll-studio-tab-number:';
const numberPreference = 'pixeldoll.tabNumber';
const tabId = queue.tabId;
const titleFor = (number = 1) => (number === 1 ? 'PixelDoll' : `PixelDoll (${number})`);
const readNumber = (value: string) => {
	const number = Number(value);
	return Number.isSafeInteger(number) && number > 0 && String(number) === value
		? number
		: undefined;
};
let ownNumber = $state<number>();
let registered = false;
let owner = $state<string>();
let ownerNumber = $state<number>();
let storageTitles = $state.raw<string[]>([]);
let refreshVersion = 0;

export const ownTabTitle = () => titleFor(ownNumber);
export const otherQueueTab = () => owner;

export async function refreshTabGuidance() {
	if (!registered) return;
	const version = ++refreshVersion;
	try {
		const { held } = await navigator.locks.query();
		if (version !== refreshVersion) return;
		const ids = new Map<string, string>();
		const numbers = new Map<string, number>();
		for (const lock of held ?? []) {
			if (!lock.clientId || !lock.name) continue;
			if (lock.name.startsWith(presence)) {
				const prefix = lock.name.startsWith(numberedPresence) ? numberedPresence : presence;
				const id = lock.name.slice(prefix.length);
				if (/^[0-9a-f-]{36}$/.test(id)) ids.set(lock.clientId, id);
			} else if (lock.name.startsWith(numberLock)) {
				const number = readNumber(lock.name.slice(numberLock.length));
				if (number !== undefined) numbers.set(lock.clientId, number);
			}
		}
		const queueClient = held?.find((lock) => lock.name === studioQueueLock)?.clientId;
		const queueId = queueClient ? ids.get(queueClient) : undefined;
		owner = queueId !== tabId ? queueId : undefined;
		ownerNumber = owner && queueClient ? numbers.get(queueClient) : undefined;
		const blockers = new Set<number>();
		for (const lock of held ?? []) {
			if (
				!lock.clientId ||
				(lock.name !== storagePresenceLock && lock.name !== storageDeletionLock)
			)
				continue;
			const id = ids.get(lock.clientId);
			const number = numbers.get(lock.clientId);
			if (id && id !== tabId && number !== undefined) blockers.add(number);
		}
		storageTitles = [...blockers].sort((a, b) => a - b).map(titleFor);
	} catch (error) {
		if (version !== refreshVersion) return;
		owner = undefined;
		ownerNumber = undefined;
		storageTitles = [];
		console.warn('Could not identify the other PixelDoll tabs.', error);
	}
}

export function trackTabGuidance() {
	if (workspaceCopy || window.top !== window || !tabId || !navigator.locks?.query) return;
	const lifetime = new AbortController();
	const { signal } = lifetime;
	let release: (() => void) | undefined;
	const held = new Promise<void>((resolve) => (release = resolve));
	let channel: BroadcastChannel | undefined;
	try {
		if (typeof BroadcastChannel !== 'undefined') channel = new BroadcastChannel(presence);
	} catch (error) {
		console.warn('Could not listen for PixelDoll tab changes.', error);
	}
	const refresh = () => void refreshTabGuidance();
	const changed = () => {
		channel?.postMessage(null); // only a hint to reread the browser's locks
		refresh();
	};
	const stop = () => {
		if (signal.aborted) return;
		registered = false;
		ownNumber = undefined;
		owner = undefined;
		ownerNumber = undefined;
		storageTitles = [];
		refreshVersion++;
		lifetime.abort();
		release?.();
		channel?.postMessage(null);
		channel?.close();
		unsubscribe();
	};
	const unsubscribe = queue.subscribe(() => refresh());
	channel?.addEventListener('message', refresh, { signal: lifetime.signal });
	window.addEventListener('focus', refresh, { signal: lifetime.signal });
	window.addEventListener('pageshow', refresh, { signal: lifetime.signal });
	document.addEventListener(
		'visibilitychange',
		() => {
			if (!document.hidden) refresh();
		},
		{
			signal: lifetime.signal
		}
	);
	window.addEventListener(
		'pagehide',
		(event) => {
			if (!event.persisted) stop();
		},
		{
			signal: lifetime.signal
		}
	);
	const registerNumber = async () => {
		let preferred: number | undefined;
		try {
			// Fresh navigations can inherit session storage from an opener or a restored session.
			const [navigation] = performance.getEntriesByType(
				'navigation'
			) as PerformanceNavigationTiming[];
			if (navigation?.type === 'reload')
				preferred = readNumber(sessionStorage.getItem(numberPreference) ?? '');
		} catch {
			// Tab numbers can still be reserved when session storage is unavailable.
		}
		const reserve = (number: number) =>
			navigator.locks.request(numberLock + number, { ifAvailable: true }, async (lock) => {
				if (!lock || signal.aborted) return false;
				try {
					sessionStorage.setItem(numberPreference, String(number));
				} catch {
					// A reload can claim a new number when session storage is unavailable.
				}
				ownNumber = number;
				changed();
				await held;
				return true;
			});
		if (preferred !== undefined && (await reserve(preferred))) return;
		for (let number = 1; !signal.aborted; number++) {
			if (number !== preferred && (await reserve(number))) return;
		}
	};
	void navigator.locks
		.request(numberedPresence + tabId, { signal }, () => {
			if (signal.aborted) return;
			registered = true;
			changed();
			void registerNumber().catch((error: unknown) => {
				if (!signal.aborted) console.warn('Could not reserve a PixelDoll tab number.', error);
			});
			return held;
		})
		.catch((error: unknown) => {
			if (!signal.aborted) console.warn('Could not register the PixelDoll tab.', error);
		});
	return stop;
}

const queueTabKey = (key: Message['key'] | undefined) =>
	key === 'state.manageCharactersInOtherTab' || key === 'state.manageMovesInOtherTab';

export const queueTabBlock = (error: unknown) => queueTabKey(errorKey(error));

export const ownerTabTitle = () =>
	ownerNumber !== undefined && queue.role === 'follower' ? titleFor(ownerNumber) : undefined;

export function ownerGuidance(text: string, short = false): string {
	const title = ownerTabTitle();
	if (!title) return text;
	return short ? `${text} · ${title}` : `${text} ${t('tabGuidance.findOwner', { title })}`;
}

export function activityStopError(error: unknown, target?: string): string {
	const key = errorKey(error);
	const text = displayError(error);
	return target &&
		target === owner &&
		(key === 'activity.stopInRunningTab' || key === 'activity.stopNoAnswer')
		? ownerGuidance(text)
		: text;
}

export function displayTabError(error: unknown): string {
	const text = displayError(error);
	return queueTabBlock(error) ? ownerGuidance(text) : text;
}

export function displayTabMessage(value: Message | string, format = displayNestedMessage): string {
	const text = format(value);
	return typeof value !== 'string' && queueTabKey(value.key) ? ownerGuidance(text) : text;
}

export function displayStorageTabMessage(value: Message | string): string {
	const text = displayNestedMessage(value);
	return typeof value !== 'string' &&
		(value.key === 'librarySettings.deleteWork.otherTabs' || value.key === 'pwa.saveFailed') &&
		storageTitles.length
		? `${text} ${displayNestedMessage(message('tabGuidance.findStorage', { titles: storageTitles }))}`
		: text;
}
