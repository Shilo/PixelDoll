// Read-only character and object library. The character ZIP and artwork pictures are public; never send an account token to an artwork URL. Only the
// equipment export, on the same fixed API origin, takes the token.
import { api, ApiError, API_BASE } from './client.ts';
import { MAX_ZIP_BYTES } from '../store/zip.ts';
import { beginActivityCall, finishActivityCall, type ActivityContext } from './activity.ts';
import { LocalizedError } from '../message.ts';
import { DIRECTIONS, type DirectionName } from '../rig/rig.ts';

/** Entries per library page. */
export const LIBRARY_PAGE = 20;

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
		`/characters?limit=${LIBRARY_PAGE}&offset=${offset}`,
		undefined,
		signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : undefined,
		{ label: 'Browse characters', background: false, ...context }
	);

/** One object made with PixelLab's Object Creator, as listed. */
export interface LibraryObject {
	id: string;
	name?: string | null;
	state_name?: string | null;
	prompt: string;
	size: { width: number; height: number };
	directions: number;
	preview_url?: string | null;
	status?: string | null;
}
export interface ObjectPage {
	objects: LibraryObject[];
	total: number;
}
/** An object's pictures: `rotation_urls` for 4 and 8 directions, `storage_urls.unknown` for a single direction. */
export interface ObjectImages {
	status?: string | null;
	rotation_urls?: Partial<Record<DirectionName, string | null>> | null;
	storage_urls?: Record<string, string> | null;
}
export const listObjects = (
	key: string,
	offset = 0,
	signal?: AbortSignal,
	context: ActivityContext = {}
) =>
	api<ObjectPage>(
		key,
		'GET',
		`/objects?limit=${LIBRARY_PAGE}&offset=${offset}`,
		undefined,
		signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : undefined,
		{ label: 'Browse objects', background: false, ...context }
	);
export const getObject = (
	key: string,
	id: string,
	signal?: AbortSignal,
	context: ActivityContext = {}
) =>
	api<ObjectImages>(
		key,
		'GET',
		`/objects/${encodeURIComponent(id)}`,
		undefined,
		signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : undefined,
		{ label: 'Open object', background: false, ...context }
	);

/** An object's pictures as art files for a character drawn in `facings`: one per facing both have, named after it
 *  ("east.png"). A single-direction object, or one with none of those facings, gives one unnamed picture, which lands on
 *  the facing shown. */
export function objectArt(
	object: ObjectImages,
	facings: readonly DirectionName[]
): { name: string; url: string }[] {
	const rotations = DIRECTIONS.flatMap((facing) => {
		const url = object.rotation_urls?.[facing];
		return url ? [{ facing, url }] : [];
	});
	const drawn = rotations.filter(({ facing }) => facings.includes(facing));
	if (drawn.length) return drawn.map(({ facing, url }) => ({ name: `${facing}.png`, url }));
	const single =
		object.storage_urls?.unknown ??
		(rotations.find(({ facing }) => facing === 'south') ?? rotations[0])?.url;
	if (!single)
		throw new LocalizedError('PixelLab has no image of this object.', 'pixelLabArt.error.noImage');
	return [{ name: 'object.png', url: single }];
}

/** A public artwork picture as an art file, logged in Activity. Never sends the account token. */
export async function downloadArt(
	url: string,
	name: string,
	signal?: AbortSignal,
	context: ActivityContext = {}
): Promise<File> {
	const timeout = AbortSignal.timeout(120_000);
	const activityId = beginActivityCall(
		'GET',
		url,
		undefined,
		{ label: 'Download artwork', background: false, ...context },
		'download'
	);
	let status: number | null = null;
	try {
		const response = await fetch(url, {
			credentials: 'omit',
			cache: 'no-store',
			signal: signal ? AbortSignal.any([signal, timeout]) : timeout
		});
		status = response.status;
		if (!response.ok)
			throw new LocalizedError(
				`PixelLab’s image download failed (${status}). Try again later.`,
				'pixelLabArt.error.download',
				{ status }
			);
		const blob = await response.blob();
		finishActivityCall(activityId, status, true);
		// Storage may not name the type; PixelLab's artwork is PNG.
		return new File([blob], name, {
			type: blob.type.startsWith('image/') ? blob.type : 'image/png'
		});
	} catch (e) {
		finishActivityCall(activityId, status, false);
		throw e;
	}
}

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

// PixelLab's whole answer to this account for another account's character (GET /characters/{id}, 403).
const OTHERS_CHARACTER = /^you don['’]t have permission to view this character\.?$/i;

/** Whether PixelLab says another account owns this character: its details answer 403 with exactly that refusal, where a
 *  character that does not exist answers 404. Free; any other answer, or none before `timeout`, is no. */
async function othersCharacter(
	key: string,
	id: string,
	signal: AbortSignal | undefined,
	timeout: AbortSignal,
	context: ActivityContext
) {
	try {
		await api(
			key,
			'GET',
			`/characters/${id}`,
			undefined,
			signal ? AbortSignal.any([signal, timeout]) : timeout,
			{ label: 'Check character owner', background: false, ...context }
		);
		return false;
	} catch (e) {
		if (signal?.aborted) throw e;
		const detail = e instanceof ApiError && (e.body as { detail?: unknown } | null)?.detail;
		return (
			e instanceof ApiError &&
			e.status === 403 &&
			typeof detail === 'string' &&
			OTHERS_CHARACTER.test(detail.trim())
		);
	}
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
	const safe = characterId(id),
		// The download and the check that may follow it share one time limit.
		timeout = AbortSignal.timeout(120_000);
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
	// PixelLab answers "Character <id> not found" both for another account's character and for one it does not have.
	let unclear = false;
	try {
		return await downloadZip(
			`${API_BASE}/characters/${safe}/equipment/export`,
			{ authorization: `Bearer ${key}` },
			signal ? AbortSignal.any([signal, timeout]) : timeout,
			{ label: 'Import equipment', background: false, ...context },
			(status, text) => {
				if (status === 404 && /no equipment/i.test(detail(text))) return null;
				if (status === 409 || status === 423)
					return new LocalizedError(
						'PixelLab is still making this character’s equipment. Try again when it finishes.',
						'import.error.equipmentPending'
					);
				unclear =
					status === 404 &&
					detail(text).toLowerCase() === `character ${safe} not found`.toLowerCase();
				return new LocalizedError(
					`PixelLab’s equipment download failed (${status}). Try again later.`,
					'import.error.equipmentExport',
					{ status }
				);
			}
		);
	} catch (e) {
		// Only the character's own answer tells them apart: another account is named only when PixelLab says so, within the
		// download's time limit; anything else stays a failed download that can be tried again.
		if (unclear && (await othersCharacter(key, safe, signal, timeout, context)))
			throw new LocalizedError(
				'Your PixelLab account doesn’t own this character, so any items and the moves drawn with them are left out.',
				'import.error.equipmentNotYours'
			);
		throw e;
	}
}
