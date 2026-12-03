import { compareVersions } from '../lib/releases.ts';
import { repository } from '../lib/repository.ts';

export type DesktopBuild = {
	version: string;
	platform: string;
	testIsolation?: boolean;
	nativeUpdater?: boolean;
	rendererGeneration?: string;
};

export type DesktopUpdateResult =
	{ kind: 'unavailable' | 'current' } | { kind: 'available'; version: string; url: string };

const supportedPlatforms = new Set([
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

export async function checkDesktopUpdate(
	build: DesktopBuild,
	signal?: AbortSignal
): Promise<DesktopUpdateResult> {
	if (
		build.testIsolation ||
		!supportedPlatforms.has(build.platform) ||
		!versionPattern.test(build.version)
	)
		return { kind: 'unavailable' };
	const timeout = AbortSignal.timeout(10_000);
	const response = await fetch('https://pixeldoll.app/releases/desktop.json', {
		cache: 'no-cache',
		credentials: 'omit',
		redirect: 'error',
		signal: signal ? AbortSignal.any([signal, timeout]) : timeout
	});
	if (response.status === 404) return { kind: 'unavailable' };
	if (!response.ok) throw new Error('Cannot load desktop releases');
	const manifest: unknown = await response.json();
	if (!isObject(manifest) || manifest.schema !== 1 || !isObject(manifest.platforms))
		throw new Error('Invalid desktop release manifest');
	if (!Object.hasOwn(manifest.platforms, build.platform)) return { kind: 'unavailable' };
	const entry = manifest.platforms[build.platform];
	if (
		!isObject(entry) ||
		typeof entry.version !== 'string' ||
		!versionPattern.test(entry.version) ||
		typeof entry.tag !== 'string' ||
		!tagPattern.test(entry.tag) ||
		(entry.tag.startsWith('desktop-') && entry.tag !== `desktop-v${entry.version}`)
	)
		throw new Error('Invalid desktop release entry');
	if (compareVersions(entry.version, build.version) <= 0) return { kind: 'current' };
	return {
		kind: 'available',
		version: entry.version,
		url: `${repository}/releases/tag/${entry.tag}`
	};
}
