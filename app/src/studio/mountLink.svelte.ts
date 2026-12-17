// Loads the characters riders link as mounts (Rig.mount), each as its own Studio shows it: saved outfit and colors,
// reloaded whenever it is saved (savedRevision). Reads happen outside rendering; the stage redraws when one lands.
import { SvelteMap } from 'svelte/reactivity';
import { recolor } from '../lib/dress/dress.ts';
import { openSource } from '../lib/dress/project.ts';
import * as db from '../lib/store/db.ts';
import type { Project } from '../lib/store/manifest.ts';
import { ProjectNotFoundError } from '../lib/store/project.ts';
import type { MountCharacter } from './experience/characterMount.ts';
import {
	setMountMotion,
	setMountResolver,
	type MountResolution
} from './experience/mountSource.ts';
import { experience } from './experience/state.svelte.ts';
import { savedRevision, store } from './state.svelte.ts';

type Entry = { revision: string; mount?: MountCharacter; failed?: 'missing' | 'unreadable' };
const loaded = new SvelteMap<string, Entry>();
const counter = $state({ loads: 0 });
const reading = new Map<string, { revision: string; done: Promise<void> }>();

function read(id: string, revision: string) {
	const current = reading.get(id);
	if (current?.revision === revision) return current.done;
	const done = openSource(id)
		.then((r) => {
			if (reading.get(id)?.revision !== revision) return;
			const outfit = r.current ?? r.project.manifest.presets[0];
			// A rename saves before the list refreshes, so only a demo takes its listed name (it says “(demo)”).
			const listed = store.projects.find((ref) => ref.id === id);
			const name = (listed?.demo && listed.name) || r.project.manifest.name;
			loaded.set(id, {
				revision,
				mount: {
					id,
					name,
					project: recolor(r.project, outfit?.variants ?? {}),
					items: outfit?.items ?? {},
					bodyFitting: r.record?.bodyFitting
				}
			});
			counter.loads++;
		})
		.catch((error: unknown) => {
			console.warn('Could not load the linked mount', id, error);
			if (reading.get(id)?.revision !== revision) return;
			loaded.set(id, {
				revision,
				failed: error instanceof ProjectNotFoundError ? 'missing' : 'unreadable'
			});
			counter.loads++;
		})
		.finally(() => {
			if (reading.get(id)?.done === done) reading.delete(id);
		});
	reading.set(id, { revision, done });
	return done;
}

const resolution = (id: string, revision: string): MountResolution => {
	const entry = loaded.get(id);
	if (entry?.mount)
		return { kind: 'character', mount: { ...entry.mount, roles: experience.liveRoles[id] } };
	return entry?.failed && entry.revision === revision
		? { kind: entry.failed }
		: { kind: 'loading' };
};

/** Characters a rider can link as its mount: every saved one, itself included (mounts never carry their own mount). */
export const mountChoices = () => store.projects.filter((ref) => !ref.dev);

/** The loaded mount character for `id`, starting a read when it is missing or was saved since;
 *  the last one shows until that read lands. */
export function mountCharacter(id: string): MountResolution {
	const revision = savedRevision(id);
	if (revision === undefined)
		return store.projects.length ? { kind: 'missing' } : { kind: 'loading' };
	if (loaded.get(id)?.revision !== revision) queueMicrotask(() => read(id, revision));
	return resolution(id, revision);
}

/** The rider's linked mount exactly as saved now, for work that cannot wait for a redraw (export). */
export async function loadedMount(rider: Project): Promise<MountResolution> {
	const id = rider.manifest.rig.mount?.character;
	if (!id) return { kind: 'saddle' };
	// A failed read is tried again: the one that failed may have been a passing storage error.
	for (let retried = false; ;) {
		const revision = savedRevision(id);
		// The list can be incomplete after a storage error, so only storage can say it is gone.
		if (revision === undefined) return { kind: (await isSaved(id)) ? 'unreadable' : 'missing' };
		const entry = loaded.get(id);
		if (entry?.revision === revision && (entry.mount || retried)) return resolution(id, revision);
		retried ||= entry?.revision === revision;
		// A save during the read starts another, so an export never names clips or wears an outfit the mount no longer has.
		await read(id, revision);
	}
}
/** True too when storage cannot answer. */
const isSaved = (id: string) =>
	db.get('projects', id).then(
		(record) => record !== undefined,
		(error: unknown) => {
			console.warn('Could not look up the linked mount', id, error);
			return true;
		}
	);

setMountResolver(
	(rider: Project) => mountCharacter(rider.manifest.rig.mount!.character),
	() => [counter.loads, [...loaded.keys()].map(savedRevision), experience.liveRoles]
);

setMountMotion((moving) => ({
	moving: moving || experience.mode === 'preview',
	flying: experience.flying,
	stowed: experience.stowed
}));
