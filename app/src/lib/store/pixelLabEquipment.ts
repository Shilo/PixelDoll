// A PixelLab character ZIP read with its paper doll's items. PixelLab exports the items per State with the account's
// token, so each State the import takes has its equipment fetched and layered on. Studio's Import sheet and the
// import_pixellab_character tool share this.
import { readCharacterZip, type ImportedCharacter } from './import.ts';

type Selection = Parameters<typeof readCharacterZip>[2];
type Poses = Parameters<typeof readCharacterZip>[3];

export interface EquippedRead {
	result: ImportedCharacter;
	/** Why items were left out: the standing State's download, or equipment that could not be used. */
	failure?: unknown;
	/** Other States whose download failed (their items alone are left out), with why. */
	failures: Map<string, unknown>;
	/** Only the standing State's items came in: the other States' equipment could not be used. */
	others: boolean;
}

/** `fetch`: one State's equipment export (null: none), or undefined to read without items. `takes`: whether the import
 *  takes a State (its pose or moves), so only those are fetched. Three downloads run at a time, the standing State
 *  first. A failed standing download leaves every item out; equipment that cannot be used is read again with the standing
 *  State's alone, then without any. */
export async function readEquippedCharacter(
	data: Uint8Array,
	standingId: string,
	selection: Selection,
	poses: Poses,
	fetch: ((stateId: string) => Promise<Uint8Array | null>) | undefined,
	takes: (stateId: string) => boolean,
	options: { aborted: () => boolean; fetching?: (active: boolean) => void }
): Promise<EquippedRead> {
	const standing = standingId.toLowerCase();
	let failure: unknown,
		failures = new Map<string, unknown>(),
		equipped = false;
	const equipment = fetch
		? async (ids: readonly string[]) => {
				const queue = ids
					.filter(takes)
					.sort(
						(a, b) => Number(b.toLowerCase() === standing) - Number(a.toLowerCase() === standing)
					);
				const found = new Map<string, Uint8Array>(),
					failed = new Map<string, unknown>();
				options.fetching?.(true);
				try {
					await Promise.all(
						Array.from({ length: Math.min(3, queue.length) }, async () => {
							for (let id = queue.shift(); id !== undefined; id = queue.shift())
								try {
									const zip = await fetch(id);
									if (zip) found.set(id, zip);
								} catch (e) {
									if (options.aborted()) throw e;
									failed.set(id, e);
								}
						})
					);
				} finally {
					options.fetching?.(false);
				}
				const standingFailure = [...failed].find(([id]) => id.toLowerCase() === standing);
				if (standingFailure) {
					failure = standingFailure[1];
					return new Map<string, Uint8Array>();
				}
				failures = failed;
				equipped = found.size > 0;
				return found;
			}
		: undefined;
	const read = (scope: 'all' | 'standing' | 'none') =>
		readCharacterZip(
			data,
			standingId,
			selection,
			poses,
			!equipment || scope === 'none'
				? undefined
				: scope === 'all'
					? equipment
					: async (ids) => equipment(ids.filter((id) => id.toLowerCase() === standing))
		);
	let result: ImportedCharacter,
		others = false;
	try {
		result = await read('all');
	} catch (e) {
		// Equipment that cannot be used leaves the character as it is: read it again with the standing State's alone,
		// then without any, and say why.
		if (!equipped || options.aborted()) throw e;
		try {
			result = await read('standing');
			others = true;
		} catch {
			if (options.aborted()) throw e;
			result = await read('none');
			failures = new Map();
		}
		failure = e;
	}
	return { result, failure, failures, others };
}
