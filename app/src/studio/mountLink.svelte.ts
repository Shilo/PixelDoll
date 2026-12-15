// Loads the characters riders link as mounts (Rig.mount), each as its own Studio shows it: saved outfit and colors,
// reloaded whenever its saved look changes. Reads happen outside rendering; the stage redraws when one lands.
import { SvelteMap } from 'svelte/reactivity';
import { recolor } from '../lib/dress/dress.ts';
import { openSource } from '../lib/dress/project.ts';
import type { Project } from '../lib/store/manifest.ts';
import type { MountCharacter } from './experience/characterMount.ts';
import {
	setMountMotion,
	setMountResolver,
	type MountResolution
} from './experience/mountSource.ts';
import { experience } from './experience/state.svelte.ts';
import { store } from './state.svelte.ts';

type Entry = { look: string; mount?: MountCharacter; failed?: true };
const loaded = new SvelteMap<string, Entry>();
const revision = $state({ loads: 0 });
const reading = new Map<string, { look: string; done: Promise<void> }>();

function read(id: string, look: string) {
	const current = reading.get(id);
	if (current?.look === look) return current.done;
	const done = openSource(id)
		.then((r) => {
			if (reading.get(id)?.look !== look) return;
			const outfit = r.current ?? r.project.manifest.presets[0];
			const name = store.projects.find((ref) => ref.id === id)?.name ?? r.project.manifest.name;
			loaded.set(id, {
				look,
				mount: {
					id,
					name,
					project: recolor(r.project, outfit?.variants ?? {}),
					items: outfit?.items ?? {}
				}
			});
			revision.loads++;
		})
		.catch((error: unknown) => {
			console.warn('Could not load the linked mount', id, error);
			if (reading.get(id)?.look !== look) return;
			loaded.set(id, { look, failed: true });
			revision.loads++;
		});
	reading.set(id, { look, done });
	return done;
}

const resolution = (id: string, look: string): MountResolution => {
	const entry = loaded.get(id);
	if (entry?.mount)
		return { kind: 'character', mount: { ...entry.mount, roles: experience.liveRoles[id] } };
	return entry?.failed && entry.look === look ? { kind: 'missing' } : { kind: 'loading' };
};

/** Characters a rider can link as its mount: every saved one, itself included (mounts never carry their own mount). */
export const mountChoices = () => store.projects.filter((ref) => !ref.dev);

/** The loaded mount character for `id`, starting a read when it is missing or its saved look changed. */
export function mountCharacter(id: string): MountResolution {
	const ref = store.projects.find((entry) => entry.id === id);
	if (!ref) return store.projects.length ? { kind: 'missing' } : { kind: 'loading' };
	if (loaded.get(id)?.look !== ref.look) queueMicrotask(() => read(id, ref.look));
	return resolution(id, ref.look);
}

/** The rider's linked mount once its current look has loaded, for work that cannot wait for a redraw (export). */
export async function loadedMount(rider: Project): Promise<MountResolution> {
	const id = rider.manifest.rig.mount?.character;
	if (!id) return { kind: 'saddle' };
	const ref = store.projects.find((entry) => entry.id === id);
	if (!ref) return { kind: 'missing' };
	if (loaded.get(id)?.look !== ref.look) await read(id, ref.look);
	return resolution(id, ref.look);
}

setMountResolver(
	(rider: Project) => mountCharacter(rider.manifest.rig.mount!.character),
	() => [revision.loads, experience.liveRoles]
);

setMountMotion((moving) => ({
	moving: moving || experience.mode === 'preview',
	flying: experience.flying
}));
