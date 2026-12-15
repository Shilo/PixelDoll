import {
	hasDesktopFeature,
	isDesktop,
	knownDesktopFeatures,
	rememberDesktopFeatures
} from '../lib/renderer.ts';

export { hasDesktopFeature, isDesktop };

interface NativeRuntime {
	Channel?: new <T>(onmessage: (value: T) => void) => object;
	invoke<T>(
		command: string,
		args?: Record<string, unknown> | Uint8Array,
		options?: { headers: Record<string, string> }
	): Promise<T>;
}

interface NativeEvent {
	listen<T>(
		event: string,
		handle: (event: { payload: T }) => void,
		options: { target: { kind: 'Webview'; label: string } }
	): Promise<() => void>;
}

const runtime = () =>
	(window as Window & { __TAURI__?: { core?: NativeRuntime; event?: NativeEvent } }).__TAURI__;

export function desktopChannel<T>(onmessage: (value: T) => void) {
	const Channel = runtime()?.core?.Channel;
	if (!Channel) throw new Error('The desktop binary channel is unavailable.');
	return new Channel(onmessage);
}

export function invoke<T>(
	command: string,
	args?: Record<string, unknown> | Uint8Array,
	options?: { headers: Record<string, string> }
): Promise<T> {
	const bridge = runtime()?.core;
	if (!isDesktop() || !bridge)
		return Promise.reject(new Error('PixelDoll desktop is unavailable.'));
	return options ? bridge.invoke<T>(command, args, options) : bridge.invoke<T>(command, args);
}

// The registration this site sends: the object of tools, instructions, profiles and what Studio serves besides tools.
// A shell whose range excludes it is refused. New behavior goes through fields the shell passes on and through
// renderer features, so this number changes only when the shell itself must.
const MIN_RENDERER_ABI = 1;
const MAX_RENDERER_ABI = 1;

export interface DesktopRendererBuild {
	brokerAvailable?: boolean;
	nativeUpdater?: boolean;
	rendererAbiMin?: number;
	rendererAbiMax?: number;
	rendererGeneration?: string;
	/** What the shell can do beyond renderer ABI 1. Empty in the first release; check it before using anything a
	 *  later shell adds. */
	rendererFeatures?: string[];
}

let featuresLoading: Promise<ReadonlySet<string>> | undefined;

/** The shell's features, read once. Empty outside Desktop, and empty (not cached) when the shell cannot be asked. */
export function loadDesktopFeatures(): Promise<ReadonlySet<string>> {
	if (!isDesktop()) return Promise.resolve(new Set());
	const known = knownDesktopFeatures();
	if (known) return Promise.resolve(known);
	featuresLoading ??= invoke<DesktopRendererBuild>('desktop_build').then(
		(build) => rememberDesktopFeatures(build?.rendererFeatures),
		(error) => {
			featuresLoading = undefined;
			console.warn('PixelDoll could not read the desktop features.', error);
			return new Set<string>();
		}
	);
	return featuresLoading;
}

let frozen: { holders: number; elements: HTMLElement[] } | undefined;

// Window keyboard shortcuts (such as Undo) still fire while the page is inert, so the freeze stops keys before Studio's
// shortcuts see them. Key listeners added earlier in the capture phase still run; none of them changes saved work.
// Browser keys such as F5 are canceled, since a reload would cut the save short, but Cmd shortcuts keep their default:
// on macOS that is how menu items such as Quit receive them.
function swallowKey(event: KeyboardEvent) {
	if (!event.metaKey) event.preventDefault();
	event.stopImmediatePropagation();
}

/** Rejects with the signal's reason once it aborts, to race a wait that must not hang a frozen page. */
export function untilAborted(signal: AbortSignal): Promise<never> {
	return new Promise((_, reject) =>
		signal.addEventListener('abort', () => reject(signal.reason), { once: true })
	);
}

/** Makes the page and its open dialogs inert and ignores keyboard shortcuts while PixelDoll saves and hands off to the
 *  shell, and returns a function that restores them. The quit and update flows can overlap, so the page thaws only
 *  when every holder has thawed. */
export function freezeInput(): () => void {
	if (frozen) frozen.holders++;
	else {
		const elements = [
			...document.querySelectorAll<HTMLElement>('body:not([inert]), dialog[open]:not([inert])')
		];
		for (const element of elements) element.inert = true;
		window.addEventListener('keydown', swallowKey, true);
		frozen = { holders: 1, elements };
	}
	let thawed = false;
	return () => {
		if (thawed || !frozen) return;
		thawed = true;
		if (--frozen.holders) return;
		for (const element of frozen.elements) element.inert = false;
		window.removeEventListener('keydown', swallowKey, true);
		frozen = undefined;
	};
}

export class IncompatibleDesktopRenderer extends Error {}

export function selectDesktopRendererAbi(build: DesktopRendererBuild | null | undefined) {
	const { rendererAbiMin, rendererAbiMax } = build ?? {};
	if (
		typeof rendererAbiMin !== 'number' ||
		typeof rendererAbiMax !== 'number' ||
		!Number.isSafeInteger(rendererAbiMin) ||
		!Number.isSafeInteger(rendererAbiMax) ||
		rendererAbiMin < 1 ||
		rendererAbiMin > rendererAbiMax
	)
		return;
	const oldest = Math.max(MIN_RENDERER_ABI, rendererAbiMin);
	const newest = Math.min(MAX_RENDERER_ABI, rendererAbiMax);
	return oldest <= newest ? newest : undefined;
}

let reloadFenceHolders = 0;
// The shell runs each command on its own task, so a release and the next acquire sent together could reach it in
// either order. Sending them one at a time keeps the shell's fence matching the holder count.
let reloadFenceQueue: Promise<unknown> = Promise.resolve();
const setReloadFence = (rendererGeneration: string, pending: boolean) => {
	// A reply that never comes must neither hold back later fence commands nor keep its holder counted, so each command
	// gets a bound from when it is sent; the shell lets a fence it was never told to lift expire.
	// A command the shell itself runs more than 10 s late could still land after the next one; that needs a stalled
	// shell, so it is accepted rather than numbering every command.
	let timer: ReturnType<typeof setTimeout> | undefined;
	const sent = reloadFenceQueue.then(() =>
		Promise.race([
			invoke('desktop_prepare_reload', { rendererGeneration, pending }),
			new Promise<never>((_, reject) => {
				timer = setTimeout(
					() => reject(new DOMException('PixelDoll did not answer.', 'TimeoutError')),
					10_000
				);
			})
		]).finally(() => clearTimeout(timer))
	);
	reloadFenceQueue = sent.catch(() => undefined);
	return sent;
};

/** Asks the shell to hold AI app work back while this page reloads or hands off, and returns its release. The shell
 *  keeps one fence per page, and the quit, update and page reload flows can overlap, so the fence lifts only when
 *  every holder has released it. */
export async function holdReloadFence(rendererGeneration: string): Promise<() => Promise<void>> {
	reloadFenceHolders++;
	let released = false;
	const release = async () => {
		if (released) return;
		released = true;
		if (--reloadFenceHolders) return;
		await setReloadFence(rendererGeneration, false);
	};
	try {
		await setReloadFence(rendererGeneration, true);
	} catch (error) {
		// Another holder may have released while this one was asking, leaving the shell's fence to this one.
		await release().catch((cleanup) =>
			console.warn('PixelDoll could not clear the MCP reload fence.', cleanup)
		);
		throw error;
	}
	return release;
}

export async function fenceDesktopPageReload() {
	const build = await invoke<DesktopRendererBuild>('desktop_build');
	if (typeof build.rendererGeneration !== 'string')
		throw new IncompatibleDesktopRenderer('PixelDoll could not identify the current Studio page.');
	return holdReloadFence(build.rendererGeneration);
}

export async function checkDesktopRendererAbi() {
	const build = await invoke<DesktopRendererBuild>('desktop_build');
	rememberDesktopFeatures(build.rendererFeatures);
	if (build.brokerAvailable === false) throw 'disconnected';
	const abi = selectDesktopRendererAbi(build);
	if (abi === undefined || typeof build.rendererGeneration !== 'string')
		throw new IncompatibleDesktopRenderer(
			'This PixelDoll desktop shell is incompatible with the Studio tool dispatcher.'
		);
	return { abi, rendererGeneration: build.rendererGeneration };
}

/** The shell's event for a Cloud Sync sign-in that came back through pixeldoll://oauth. */
export const DESKTOP_SIGN_IN_EVENT = 'pixeldoll-oauth-callback';

export function listenDesktop<T>(event: string, handle: (payload: T) => void) {
	const bridge = runtime()?.event;
	if (!isDesktop() || !bridge)
		return Promise.reject(new Error('PixelDoll desktop events are unavailable.'));
	return bridge.listen<T>(event, ({ payload }) => handle(payload), {
		target: { kind: 'Webview', label: 'main' }
	});
}
