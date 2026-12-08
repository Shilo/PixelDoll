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
	if (/Linux/i.test(userAgent)) return ['linux-x86_64'];
	return [];
}

export async function desktopRelease(platforms: string[], signal?: AbortSignal) {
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
	let best: { version: string; url: string } | undefined;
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
		if (!best || compareVersions(entry.version, best.version) > 0)
			best = { version: entry.version, url: `${repository}/releases/tag/${entry.tag}` };
	}
	return best;
}
