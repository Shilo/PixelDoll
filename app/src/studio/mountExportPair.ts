import { lazy } from '../lib/lazy.ts';
import type { MountGap, MountPair } from '../lib/export/mount-pair.ts';
import type { Preset, Project } from '../lib/store/manifest.ts';

/** The mount presentation only riders of a character need. Studio prefetches it after startup like the export builder
 *  (loadExportBuild), so a quick ZIP still works after a deploy replaced the files. */
export const loadMountExport = () =>
	lazy(() => Promise.all([import('./mountLink.svelte.ts'), import('./experience/mountExport.ts')]));

/** The rider's mount.json for an export once its linked character has loaded, or why that character is left out;
 *  undefined without a link. */
export async function exportMountPair(
	projectId: string,
	project: Project,
	items: Preset['items']
): Promise<MountPair | MountGap | undefined> {
	if (!project.manifest.rig.mount) return undefined;
	const [{ loadedMount }, { mountPair }] = await loadMountExport();
	const source = await loadedMount(project);
	return (
		mountPair(projectId, project, items, source) ??
		(source.kind === 'missing' || source.kind === 'unreadable' ? source.kind : 'no-art')
	);
}
