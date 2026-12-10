import { lazy } from '../lib/lazy.ts';
import type { Preset, Project } from '../lib/store/manifest.ts';

/** The mount presentation only riders of a character need. Studio prefetches it after startup like the export builder
 *  (loadExportBuild), so a quick ZIP still works after a deploy replaced the files. */
export const loadMountExport = () =>
	lazy(() => Promise.all([import('./mountLink.svelte.ts'), import('./experience/mountExport.ts')]));

/** The rider's mount.json for an export once its linked character has loaded; none without one. */
export async function exportMountPair(projectId: string, project: Project, items: Preset['items']) {
	if (!project.manifest.rig.mount) return undefined;
	const [{ loadedMount }, { mountPair }] = await loadMountExport();
	return mountPair(projectId, project, items, await loadedMount(project)) ?? undefined;
}
