import { compareVersions } from './releases.ts';
import { repository } from './repository.ts';

export const supportedDesktopPlatforms = new Set([
	'windows-x86_64',
	'macos-aarch64',
	'macos-x86_64',
	'linux-x86_64'
]);
const number = '(?:0|[1-9][0-9]{0,8})';
const versionPattern = new RegExp(`^${number}\\.${number}\\.${number}$`);
const tagPattern = new RegExp(`^(?:desktop-)?v${number}\\.${number}\\.${number}$`);
const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

export const validDesktopVersion = (version: string) => versionPattern.test(version);

export function browserDesktopPlatforms({
	userAgent,
	platform,
	maxTouchPoints
}: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'>) {
	if (
		/Android|Mobile|iPhone|iPad|iPod|CrOS/i.test(userAgent) ||
		(platform === 'MacIntel' && maxTouchPoints > 1)
	)
		return [];
	if (/Windows/i.test(userAgent)) return ['windows-x86_64'];
	if (/Macintosh/i.test(userAgent)) return ['macos-aarch64', 'macos-x86_64'];
	// No ARM package is published, so the feed has no entry under its key.
	if (/Linux/i.test(userAgent))
		return [/aarch64|\barm/i.test(`${userAgent} ${platform}`) ? 'linux-aarch64' : 'linux-x86_64'];
	return [];
}

export type DesktopOs = 'windows' | 'mac' | 'linux';

/** The desktop system a browser runs on, from the feed keys browserDesktopPlatforms offers it. */
export const desktopOs = (platforms: string[]): DesktopOs | undefined =>
	platforms[0]?.startsWith('windows-')
		? 'windows'
		: platforms[0]?.startsWith('macos-')
			? 'mac'
			: platforms[0]?.startsWith('linux-')
				? 'linux'
				: undefined;

export type DesktopRelease = {
	version: string;
	/** The release page, which lists every platform's file and the checksums. */
	url: string;
	/** The file a person installs on this platform, when the feed names one. */
	download?: string;
};

/** The installer each feed key's system opens; anything else, such as another system's file, is not offered. */
const installers: Record<string, string> = {
	'windows-x86_64': '.exe',
	'macos-aarch64': '.dmg',
	'macos-x86_64': '.dmg',
	'linux-x86_64': '.deb'
};
const fileName = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The entry's `download`, the installer a person opens, when it is this release's file on GitHub for the entry's own
 *  system; otherwise none. */
function downloadOf(platform: string, entry: Record<string, unknown>, tag: string) {
	const prefix = `${repository}/releases/download/${tag}/`;
	const value = entry.download;
	if (typeof value !== 'string' || !value.startsWith(prefix)) return;
	const file = value.slice(prefix.length);
	if (fileName.test(file) && installers[platform] && file.endsWith(installers[platform]))
		return value;
}

/** This system's newest release; `null` when a release is published with nothing for this system, `undefined` when
 *  none is published (or for a phone, which has no desktop system). */
export async function desktopRelease(
	platforms: string[],
	signal?: AbortSignal
): Promise<DesktopRelease | null | undefined> {
	if (!platforms.length) return;
	const timeout = AbortSignal.timeout(10_000);
	const response = await fetch('https://pixeldoll.app/releases/desktop.json', {
		cache: 'no-cache',
		credentials: 'omit',
		redirect: 'error',
		signal: signal ? AbortSignal.any([signal, timeout]) : timeout
	});
	if (response.status === 404) return;
	if (!response.ok) throw new Error('Cannot load desktop releases');
	const manifest: unknown = await response.json();
	if (!isObject(manifest) || manifest.schema !== 1 || !isObject(manifest.platforms))
		throw new Error('Invalid desktop release manifest');
	let best: DesktopRelease | null = null;
	for (const platform of platforms) {
		if (!Object.hasOwn(manifest.platforms, platform)) continue;
		const entry = manifest.platforms[platform];
		if (
			!isObject(entry) ||
			typeof entry.version !== 'string' ||
			!validDesktopVersion(entry.version) ||
			typeof entry.tag !== 'string' ||
			!tagPattern.test(entry.tag) ||
			(entry.tag.startsWith('desktop-') && entry.tag !== `desktop-v${entry.version}`)
		)
			throw new Error('Invalid desktop release entry');
		const download = downloadOf(platform, entry, entry.tag),
			newer = best ? compareVersions(entry.version, best.version) : 1;
		// Of two builds at one version (Apple silicon and Intel), one this computer can install wins.
		if (newer > 0 || (newer === 0 && download && !best?.download))
			best = { version: entry.version, url: `${repository}/releases/tag/${entry.tag}`, download };
	}
	return best;
}

type ArchitectureHint = {
	userAgentData?: {
		getHighEntropyValues?(hints: string[]): Promise<{ architecture?: string }>;
	};
};

/** The newest release for the computer this browser runs on. Chromium names x86_64 on every Linux computer, so there its
 *  architecture hint decides. */
export async function browserDesktopRelease(signal?: AbortSignal) {
	const platforms = browserDesktopPlatforms(navigator);
	if (platforms[0] === 'linux-x86_64') {
		const { userAgentData } = navigator as ArchitectureHint;
		const hints = await userAgentData?.getHighEntropyValues?.(['architecture']).catch(() => {});
		if (hints?.architecture === 'arm') platforms[0] = 'linux-aarch64';
	}
	return desktopRelease(platforms, signal);
}
