// Read-only character library. The character ZIP is public; never send an account token to an artwork URL. Only the
// equipment export, on the same fixed API origin, takes the token.
import { api, API_BASE } from './client.ts';
import { MAX_ZIP_BYTES } from '../store/zip.ts';
import { beginActivityCall, finishActivityCall, type ActivityContext } from './activity.ts';
import { LocalizedError } from '../message.ts';

export interface LibraryCharacter {
	id: string;
	name: string;
	prompt?: string;
	directions: number;
	animation_count: number;
	preview_url?: string;
	size?: { width: number; height: number };
}
export interface CharacterPage {
	characters: LibraryCharacter[];
	total: number;
}
export const listCharacters = (
	key: string,
	offset = 0,
	signal?: AbortSignal,
	context: ActivityContext = {}
) =>
	api<CharacterPage>(
		key,
		'GET',
		`/characters?limit=20&offset=${offset}`,
		undefined,
		signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : undefined,
		{ label: 'Browse characters', background: false, ...context }
	);

export const isCharacterId = (value: unknown): value is string =>
	typeof value === 'string' &&
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/** Accept only an ID or an actual PixelLab creator link, never arbitrary fetch destinations. */
export function characterId(value: string): string {
	let id = value.trim();
	if (/^https?:\/\//i.test(id)) {
		const url = new URL(id);
		if (
			url.protocol !== 'https:' ||
			!['pixellab.ai', 'www.pixellab.ai', 'api.pixellab.ai'].includes(url.hostname)
		)
			throw new Error('Use a character ID or a link from pixellab.ai.');
		const candidates = [
			url.searchParams.get('character_id'),
			url.searchParams.get('id'),
			...url.pathname.split('/'),
			...url.hash.split(/[/?=&]/)
		];
		id = candidates.find(isCharacterId) ?? '';
	}
	if (!isCharacterId(id))
		throw new Error('Enter the character’s UUID from PixelLab or its creator link.');
	return id;
}

/** Where a library preview may be: PixelLab's preview_url always names the south view, which a 2-direction (east/west)
 *  character does not have, so its other standing views are tried after it. */
export function previewUrls(url: string): string[] {
	const view = /\/rotations\/(south|east|west|north)\.png$/,
		named = URL.canParse(url) && new URL(url).pathname.match(view)?.[1];
	if (!named) return [url];
	return [named, ...['south', 'east', 'west', 'north'].filter((dir) => dir !== named)].map(
		(dir) => {
			const next = new URL(url);
			next.pathname = next.pathname.replace(view, `/rotations/${dir}.png`);
			return next.href;
		}
	);
}

/** The character's page on PixelLab. */
export const pixelLabCharacterPage = (id: string) =>
	`https://www.pixellab.ai/create-character/${characterId(id)}`;

/** A ZIP download read in full, refused past the import limit and logged in Activity. */
async function downloadZip(
	url: string,
	/** Only for the token-protected equipment export; the public ZIP sends no headers at all. */
	headers: Record<string, string> | undefined,
	signal: AbortSignal | undefined,
	context: ActivityContext,
	/** The error for a refused response (its status and text), or null when it means there is nothing to download. */
	refused: (status: number, text: string) => Error | null
): Promise<Uint8Array | null> {
	const timeout = AbortSignal.timeout(120_000);
	const activityId = beginActivityCall('GET', url, undefined, context, 'download');
	let status: number | null = null;
	try {
		const response = await fetch(url, {
			signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
			credentials: 'omit',
			// A token must not follow an unexpected redirect; the public ZIP may be redirected as before.
			redirect: headers ? 'error' : 'follow',
			cache: 'no-store',
			...(headers && { headers })
		});
		status = response.status;
		if (!response.ok) {
			const error = refused(response.status, await response.text().catch(() => ''));
			if (error) throw error;
			finishActivityCall(activityId, status, true);
			return null;
		}
		if (Number(response.headers.get('content-length')) > MAX_ZIP_BYTES)
			throw new LocalizedError(
				'This character ZIP exceeds the 64 MB import limit.',
				'import.error.pixelLabTooLarge'
			);
		const reader = response.body?.getReader();
		if (!reader)
			throw new LocalizedError('PixelLab returned an empty export.', 'import.error.pixelLabEmpty');
		const chunks: Uint8Array[] = [];
		let size = 0;
		try {
			for (;;) {
				const r = await reader.read();
				if (r.done) break;
				size += r.value.length;
				if (size > MAX_ZIP_BYTES)
					throw new LocalizedError(
						'This character ZIP exceeds the 64 MB import limit.',
						'import.error.pixelLabTooLarge'
					);
				chunks.push(r.value);
			}
		} finally {
			await reader.cancel();
		}
		const bytes = new Uint8Array(size);
		let at = 0;
		for (const chunk of chunks) {
			bytes.set(chunk, at);
			at += chunk.length;
		}
		finishActivityCall(activityId, status, true);
		return bytes;
	} catch (e) {
		finishActivityCall(activityId, status, false);
		throw e;
	}
}

export async function downloadCharacter(
	id: string,
	signal?: AbortSignal,
	context: ActivityContext = {}
): Promise<Uint8Array> {
	const safe = characterId(id);
	return (await downloadZip(
		`${API_BASE}/characters/${safe}/zip`,
		undefined,
		signal,
		{ label: 'Import character', background: false, ...context },
		(status) =>
			status === 423
				? new LocalizedError(
						'PixelLab is still generating this character. Try importing again when it finishes.',
						'import.error.pixelLabPending'
					)
				: status === 404
					? new LocalizedError(
							'PixelLab could not find this character.',
							'import.error.pixelLabNotFound'
						)
					: status === 422
						? new LocalizedError(
								'PixelLab could not finish generating this character, so there is nothing to import.',
								'import.error.pixelLabFailed'
							)
						: new LocalizedError(
								`PixelLab export failed (${status}). Try again later.`,
								'import.error.pixelLabExport',
								{ status }
							)
	))!;
}

/** One character state's equipment export (outfit.json with its bare body and every item as a layer), or null when it has
 *  no equipment: PixelLab answers 404 for that, and the character itself was found by its ZIP first. Free; needs the
 *  account's token, unlike the public character ZIP. */
export async function downloadEquipment(
	key: string,
	id: string,
	signal?: AbortSignal,
	context: ActivityContext = {}
): Promise<Uint8Array | null> {
	const safe = characterId(id);
	// PixelLab answers 404 both when the character has no equipment ("…no equipment yet") and when another account owns
	// it ("Character <id> not found"); any other answer stays a failure that can be tried again.
	const detail = (text: string) => {
		try {
			const value: unknown = JSON.parse(text);
			return typeof value === 'object' &&
				value &&
				'detail' in value &&
				typeof value.detail === 'string'
				? value.detail
				: '';
		} catch {
			return ''; // Not JSON: an unrecognized answer, reported below as a failed download.
		}
	};
	return downloadZip(
		`${API_BASE}/characters/${safe}/equipment/export`,
		{ authorization: `Bearer ${key}` },
		signal,
		{ label: 'Import equipment', background: false, ...context },
		(status, text) =>
			status === 404 && /no equipment/i.test(detail(text))
				? null
				: status === 404 &&
					  detail(text).toLowerCase() === `character ${safe} not found`.toLowerCase()
					? new LocalizedError(
							'PixelLab shares a character’s equipment only with the account that made it.',
							'import.error.equipmentNotYours'
						)
					: status === 409 || status === 423
						? new LocalizedError(
								'PixelLab is still making this character’s equipment. Try again when it finishes.',
								'import.error.equipmentPending'
							)
						: new LocalizedError(
								`PixelLab’s equipment download failed (${status}). Try again later.`,
								'import.error.equipmentExport',
								{ status }
							)
	);
}
