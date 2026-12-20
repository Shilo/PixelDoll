import { LoadError, lazy } from '../lib/lazy.ts';
import type { MountGap, MountPair } from '../lib/export/mount-pair.ts';
import type { Preset, Project } from '../lib/store/manifest.ts';

/** The mount presentation only riders of a character need. Studio prefetches it after startup like the export builder
 *  (loadExportBuild), so a quick ZIP still works after a deploy replaced the files. */
export const loadMountExport = () =>
	lazy(() => Promise.all([import('./mountLink.svelte.ts'), import('./experience/mountExport.ts')]));

/** The rider's mount.json for an export once its mount (linked or the default) has loaded, or why that character is left
 *  out. */
export async function exportMountPair(
	projectId: string,
	project: Project,
	items: Preset['items']
): Promise<MountPair | MountGap> {
	// Every rider exports a mount, so a mount module that could not load (offline after a deploy) leaves only mount.json
	// out, with its export note, not the whole export.
	const modules = await loadMountExport().catch((error: unknown) => {
		if (error instanceof LoadError) return null;
		throw error;
	});
	if (!modules) return 'unreadable';
	const [{ loadedMount }, { mountPair }] = modules;
	const source = await loadedMount(project);
	return (
		mountPair(projectId, project, items, source) ??
		(source.kind === 'missing' || source.kind === 'unreadable' ? source.kind : 'no-art')
	);
}
