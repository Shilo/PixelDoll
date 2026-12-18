// The Import page of New item: reads a PixelDoll character ZIP (a backup, a Download ZIP or a friend's character) and offers
// its items as the wardrobe offers another saved character's: a free exact copy, re-fit or copy worn as drawn, or, for
// another body, making it new through the New item form. The ZIP is never stored: copies write the images they use.
import { LocalizedError, errorMessage, message, type Message } from '../lib/message.ts';
import { loadProject } from '../lib/store/project.ts';
import { listShared, type BundledSource, type SharedItem } from '../lib/equipment/shared.ts';
import { itemKey } from '../lib/equipment/copy.ts';
import { sameGeometry } from '../lib/equipment/compatibility.ts';
import type { Img } from '../lib/image/png.ts';
import { sameBodyOnFrame, type MoveRecord } from '../lib/rig/moveImport.ts';
import type { Item } from '../lib/store/manifest.ts';
import type { ImportedCharacter } from '../lib/store/import.ts';
import { formatList } from './displayDirectionProblem.ts';
import { fileDrop } from './fileDrop.ts';
import { readZipFiles } from './zipImport.ts';
import { isArtFile } from './artFile.ts';
import { doc, flushSave, importItems, toast, ui } from './state.svelte.ts';

/** The ZIP as read: its character and decoded images. */
export interface ZipCharacter {
	id: string;
	record: MoveRecord;
	images: ReadonlyMap<string, Img>;
}

/** The character as saved now, and the ZIP as it is offered to it: lined up with its frame when it is the same body drawn
 *  on another frame size (PixelLab frames a character to fit its largest move, its equipment on the standing frame), so
 *  its items copy exactly. */
export async function offered(projectId: string, zip: ZipCharacter) {
	await flushSave();
	const { rec, project } = await loadProject(projectId);
	const target = { record: rec, images: project.images };
	const moved = await sameBodyOnFrame(target, zip);
	const lined = moved && sameGeometry(moved.record.manifest, rec.manifest) ? moved : zip;
	const m = lined.record.manifest;
	const source: BundledSource = {
		id: zip.id,
		manifest: m,
		variants: m.presets[0]?.variants ?? {},
		images: lined.images
	};
	return { rec, project, source };
}

/** A read ZIP as an item source. */
export function zipCharacter(imported: ImportedCharacter): ZipCharacter {
	const m = imported.project.manifest;
	return {
		id: `zip:${m.exportId ?? m.name}`,
		record: { ...imported.extra, manifest: m },
		images: imported.project.images
	};
}

/** The ZIP's items as this character, saved now, is offered them: best fit first, and those it already has. */
export async function listZipItems(projectId: string, zip: ZipCharacter) {
	const { rec, project, source } = await offered(projectId, zip);
	const m = source.manifest;
	const listed = await listShared(projectId, rec.manifest, project.images, [source], {
		saved: false
	});
	const own = new Set(
		rec.manifest.items.filter((it) => it.status === 'accepted').map((it) => itemKey(it, projectId))
	);
	const present = m.items.filter(
		(item) =>
			item.status === 'accepted' &&
			item.id !== m.rig.baseItem &&
			item.slot !== 'body' &&
			!item.variantOf &&
			own.has(itemKey(item, source.id))
	);
	return {
		source,
		entries: listed.items,
		present,
		skipped: listed.skipped,
		own: rec.manifest.items.filter((it) => it.slot !== 'body' && !it.variantOf)
	};
}

export class ItemImporter {
	/** Images instead of a ZIP: lined up and drawn on in the drawing surface. */
	private readonly art?: (files: readonly File[]) => void;
	constructor(art?: (files: readonly File[]) => void) {
		this.art = art;
	}
	busy = $state(false);
	dragging = $state(false);
	error = $state<string | Message>('');
	cause = $state<unknown>();
	review = $state.raw<{
		projectId: string;
		zip: ZipCharacter;
		/** The ZIP as offered: lined up with this character's frame when it is the same body on another frame size. */
		source: BundledSource;
		/** Free to import or to make new, best fit first. */
		entries: SharedItem[];
		/** The ZIP's items this character already has (same category and request). */
		present: Item[];
		/** Items whose images could not be read. */
		skipped: number;
		/** This character's items when read: names an import numbers past. */
		own: Item[];
	}>();
	/** Item ids (in the ZIP) to import. */
	chosen = $state<string[]>([]);
	readonly free = $derived(this.review?.entries.filter((entry) => entry.fit !== 'remake') ?? []);
	readonly ready = $derived(this.free.length > 0);
	gone = false;
	readonly drop = fileDrop(
		() => this.busy,
		(active) => (this.dragging = active),
		(files) => void this.read(files)
	);

	private fail(e: unknown) {
		this.error = errorMessage(e);
		this.cause = e instanceof LocalizedError ? undefined : e;
	}
	async read(files: readonly File[]) {
		if (this.busy) return;
		this.error = '';
		this.cause = undefined;
		if (this.art && files.length && files.every(isArtFile)) {
			this.art(files);
			return;
		}
		this.busy = true;
		try {
			const projectId = doc.id;
			await this.list(projectId, zipCharacter(await readZipFiles(files)));
		} catch (e) {
			if (!this.gone) this.fail(e);
		} finally {
			if (!this.gone) this.busy = false;
		}
	}
	/** Lists the ZIP's items against the character as saved now, choosing every free item. */
	private async list(projectId: string, zip: ZipCharacter) {
		const listed = await listZipItems(projectId, zip);
		if (this.gone) return;
		this.review = { projectId, zip, ...listed };
		this.chosen = this.free.map((entry) => entry.item.id);
	}
	toggle(id: string, on: boolean) {
		this.chosen = on ? [...this.chosen, id] : this.chosen.filter((entry) => entry !== id);
	}
	async save() {
		const review = this.review;
		if (!review || !this.chosen.length || this.busy) return;
		this.busy = true;
		this.error = '';
		this.cause = undefined;
		try {
			const entries = this.free.filter((entry) => this.chosen.includes(entry.item.id));
			// Lined up again with the character as it is now: its frame may have changed since the listing.
			const { source } = await offered(review.projectId, review.zip);
			if (this.gone) return;
			const { added, skipped, failed, notes } = await importItems(
				review.projectId,
				source,
				entries
			);
			const notices: Message[] = [];
			if (added.length)
				notices.push(
					message('moveImport.imported', { names: formatList(added.map((item) => item.name)) })
				);
			if (skipped.length)
				notices.push(
					message('itemImport.notFitted', {
						names: formatList(skipped.map((entry) => entry.item.name))
					})
				);
			notices.push(...notes);
			if (notices.length)
				toast(notices, {
					tone:
						skipped.length || failed.length || added.some((it) => it.unfitted || it.refit)
							? 'warning'
							: 'success'
				});
			if (!skipped.length && !failed.length) {
				ui.sheet = null;
				return;
			}
			// Some stayed behind: the page shows what is here now, and why the first failure failed.
			if (this.gone) return;
			await this.list(review.projectId, review.zip);
			const [first] = failed;
			if (first && !this.gone) {
				this.error = message('state.couldNotAddNameReason', {
					name: first.entry.item.name,
					reason: errorMessage(first.error)
				});
				this.cause = first.error instanceof LocalizedError ? undefined : first.error;
			}
		} catch (e) {
			if (!this.gone) this.fail(e);
		} finally {
			if (!this.gone) this.busy = false;
		}
	}
}
