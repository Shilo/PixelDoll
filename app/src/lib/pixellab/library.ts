// Read-only character library. The ZIP endpoint is public; never send an account token to an artwork URL.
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

/** The character's page on PixelLab. Its Export → Equipment spritesheets (ZIP) is the only download of a paper doll's
 *  separate items: the API and the character ZIP carry the body alone. */
export const pixelLabCharacterPage = (id: string) =>
	`https://www.pixellab.ai/create-character/${characterId(id)}`;

export async function downloadCharacter(
	id: string,
	signal?: AbortSignal,
	context: ActivityContext = {}
): Promise<Uint8Array> {
	const safe = characterId(id);
	const timeout = AbortSignal.timeout(120_000);
	const url = `${API_BASE}/characters/${safe}/zip`;
	const activityId = beginActivityCall(
		'GET',
		url,
		undefined,
		{ label: 'Import character', background: false, ...context },
		'download'
	);
	let status: number | null = null;
	try {
		const response = await fetch(url, {
			signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
			credentials: 'omit',
			cache: 'no-store'
		});
		status = response.status;
		if (!response.ok)
			throw response.status === 423
				? new LocalizedError(
						'PixelLab is still generating this character. Try importing again when it finishes.',
						'import.error.pixelLabPending'
					)
				: response.status === 404
					? new LocalizedError(
							'PixelLab could not find this character.',
							'import.error.pixelLabNotFound'
						)
					: response.status === 422
						? new LocalizedError(
								'PixelLab could not finish generating this character, so there is nothing to import.',
								'import.error.pixelLabFailed'
							)
						: new LocalizedError(
								`PixelLab export failed (${response.status}). Try again later.`,
								'import.error.pixelLabExport',
								{ status: response.status }
							);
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
