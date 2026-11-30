import { t } from 'svelte-whisper';
import { displayError, displayNestedMessage } from '../lib/i18n.ts';
import { errorKey, message, type Message } from '../lib/message.ts';
import { queue, studioQueueLock } from '../lib/pixellab/queue.ts';
import { storageDeletionLock, storagePresenceLock } from '../lib/store/db.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';

const presence = 'pixeldoll-studio-title:';
const tabId = queue.tabId;
const titleFor = (id: string) => `PixelDoll · ${id.slice(0, 8).toUpperCase()}`;
let registered = $state(false);
let owner = $state<string>();
let storageTitles = $state.raw<string[]>([]);
let refreshVersion = 0;

export const ownTabTitle = () => (registered && tabId ? titleFor(tabId) : 'PixelDoll');
export const otherQueueTab = () => owner;

export async function refreshTabGuidance() {
	if (!registered) return;
	const version = ++refreshVersion;
	try {
		const { held } = await navigator.locks.query();
		if (version !== refreshVersion) return;
		const titles = new Map<string, string>();
		for (const lock of held ?? [])
			if (lock.clientId && lock.name?.startsWith(presence)) {
				const id = lock.name.slice(presence.length);
				if (/^[0-9a-f-]{36}$/.test(id)) titles.set(lock.clientId, id);
			}
		const titleCounts = new Map<string, number>();
		for (const id of titles.values()) {
			const title = titleFor(id);
			titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
		}
		const unambiguous = (id?: string) =>
			id && id !== tabId && titleCounts.get(titleFor(id)) === 1 ? id : undefined;
		const queueClient = held?.find((lock) => lock.name === studioQueueLock)?.clientId;
		owner = unambiguous(queueClient ? titles.get(queueClient) : undefined);
		const blockers = new Set<string>();
		for (const lock of held ?? []) {
			if (
				!lock.clientId ||
				(lock.name !== storagePresenceLock && lock.name !== storageDeletionLock)
			)
				continue;
			const id = unambiguous(titles.get(lock.clientId));
			if (id) blockers.add(titleFor(id));
		}
		storageTitles = [...blockers].sort();
	} catch (error) {
		if (version !== refreshVersion) return;
		owner = undefined;
		storageTitles = [];
		console.warn('Could not identify the other PixelDoll tabs.', error);
	}
}

export function trackTabGuidance() {
	if (workspaceCopy || window.top !== window || !tabId || !navigator.locks?.query) return;
	const lifetime = new AbortController();
	let release: (() => void) | undefined;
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
		if (lifetime.signal.aborted) return;
		registered = false;
		owner = undefined;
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
	void navigator.locks
		.request(presence + tabId, { signal: lifetime.signal }, () => {
			if (lifetime.signal.aborted) return;
			registered = true;
			changed();
			return new Promise<void>((resolve) => (release = resolve));
		})
		.catch((error: unknown) => {
			if (!lifetime.signal.aborted)
				console.warn('Could not register the PixelDoll tab title.', error);
		});
	return stop;
}

const queueTabKey = (key: Message['key'] | undefined) =>
	key === 'state.manageCharactersInOtherTab' || key === 'state.manageMovesInOtherTab';

export const queueTabBlock = (error: unknown) => queueTabKey(errorKey(error));

export function ownerGuidance(text: string, short = false): string {
	if (!owner || queue.role !== 'follower') return text;
	const title = titleFor(owner);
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
