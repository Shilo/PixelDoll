import { compareVersions } from '../lib/releases.ts';
import {
	desktopRelease,
	supportedDesktopPlatforms,
	validDesktopVersion
} from '../lib/desktopReleases.ts';

export type DesktopBuild = {
	version: string;
	platform: string;
	testIsolation?: boolean;
	nativeUpdater?: boolean;
};

export type DesktopUpdateResult =
	{ kind: 'unavailable' | 'current' } | { kind: 'available'; version: string; url: string };

export async function checkDesktopUpdate(
	build: DesktopBuild,
	signal?: AbortSignal
): Promise<DesktopUpdateResult> {
	if (
		build.testIsolation ||
		!supportedDesktopPlatforms.has(build.platform) ||
		!validDesktopVersion(build.version)
	)
		return { kind: 'unavailable' };
	const entry = await desktopRelease([build.platform], signal);
	if (!entry) return { kind: 'unavailable' };
	if (compareVersions(entry.version, build.version) <= 0) return { kind: 'current' };
	return { kind: 'available', version: entry.version, url: entry.url };
}
