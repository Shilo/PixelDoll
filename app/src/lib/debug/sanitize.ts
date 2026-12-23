// Turns any app value into plain JSON for a debugging backup: everything kept for diagnosis, minus what must never leave the
// device (PixelLab keys, signed URL queries) and what would only bloat the file (inline image data, binary buffers).
// Typed IDs, hashes and prompts stay: the backup goes privately to whoever helps the user, never to a public issue.
import { workspaceKeys } from '../store/workspace-mode.ts';

const MAX_DEPTH = 40;
const MAX_STRING = 20_000;
export const SECRET_FIELD =
	/^(authorization|api[-_]?key|apikey|token|secret|password|pixellabApiKey)$/i;
const BASE64 = /^[A-Za-z0-9+/=\s]+$/;
/** Image data inside other text, however small: data URLs, images by their first bytes (PNG, GIF, WebP, JPEG), and the
 *  `base64` field of JSON saved as text, escaped once or more. */
const DATA_URL = /data:[\w.+-]+\/[\w.+-]+(?:;[\w.+=-]+)*;base64,[A-Za-z0-9+/=]*/g;
const INLINE_IMAGE = /(?<![A-Za-z0-9+/])(?:iVBORw0KGgo|R0lGOD|UklGR|\/9j\/)[A-Za-z0-9+/]*={0,2}/g;
const BASE64_FIELD = /("base64\\*"\s*:\s*\\*")([A-Za-z0-9+/=]+)/g;
const SIGNED_URL = /(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/g;

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Every spelling of a key a string could carry: as typed, JSON-escaped and URL-encoded. */
export function keyForms(keys: readonly (string | null | undefined)[]): string[] {
	const forms = new Set<string>();
	for (const key of keys) {
		const value = key?.trim();
		if (!value || value.length < 8) continue;
		forms.add(value);
		forms.add(JSON.stringify(value).slice(1, -1));
		forms.add(encodeURIComponent(value));
	}
	return [...forms];
}

const base64Note = (data: string) => `[base64, ${data.length} characters]`;

export function scrubText(text: string, forms: readonly string[]): string {
	let out = text;
	for (const form of forms) out = out.split(form).join('[PixelLab key]');
	if (out.startsWith('data:')) return `[data URL, ${out.length} characters]`;
	if (out.length > 2000 && BASE64.test(out.slice(0, 4000))) return base64Note(out);
	// Signed URLs first: a query cut up by the image notes would keep the part after them.
	out = out
		.replace(SIGNED_URL, '$1?[query removed]')
		.replace(DATA_URL, (url) => `[data URL, ${url.length} characters]`)
		.replace(INLINE_IMAGE, base64Note)
		.replace(BASE64_FIELD, (_, field: string, data: string) => field + base64Note(data));
	return out.length > MAX_STRING
		? `${out.slice(0, MAX_STRING)}… [${out.length - MAX_STRING} more characters]`
		: out;
}

/** `value` as JSON with keys, inline images, binary data and URL queries removed. Never throws. */
export function sanitize(value: unknown, forms: readonly string[]): Json {
	const seen = new WeakSet<object>();
	const walk = (input: unknown, depth: number): Json | undefined => {
		if (input === null || input === undefined) return null;
		switch (typeof input) {
			case 'string':
				return scrubText(input, forms);
			case 'number':
				return Number.isFinite(input) ? input : String(input);
			case 'boolean':
				return input;
			case 'bigint':
				return input.toString();
			case 'function':
			case 'symbol':
				return undefined;
		}
		const object = input as object;
		if (depth > MAX_DEPTH) return '[too deep]';
		if (seen.has(object)) return '[circular]';
		seen.add(object);
		try {
			if (object instanceof Date) return object.toISOString();
			if (object instanceof Error)
				return {
					name: object.name,
					message: scrubText(object.message, forms),
					...(object.stack && { stack: scrubText(object.stack, forms) }),
					...(object.cause !== undefined && { cause: walk(object.cause, depth + 1) ?? null })
				};
			if (typeof Blob !== 'undefined' && object instanceof Blob)
				return `[blob ${object.type || 'unknown type'}, ${object.size} bytes]`;
			if (object instanceof ArrayBuffer) return `[${object.byteLength} bytes]`;
			if (ArrayBuffer.isView(object)) return `[${object.byteLength} bytes]`;
			if (typeof ImageData !== 'undefined' && object instanceof ImageData)
				return `[image ${object.width}x${object.height}]`;
			if (typeof ImageBitmap !== 'undefined' && object instanceof ImageBitmap)
				return `[image ${object.width}x${object.height}]`;
			if (typeof Element !== 'undefined' && object instanceof Element)
				return `[element ${object.tagName.toLowerCase()}]`;
			if (object instanceof Map)
				return [...object].map(([key, entry]) => [
					walk(key, depth + 1) ?? null,
					walk(entry, depth + 1) ?? null
				]);
			if (object instanceof Set || Array.isArray(object))
				return [...(object as Iterable<unknown>)].map((entry) => walk(entry, depth + 1) ?? null);
			const out: { [key: string]: Json } = {};
			for (const [key, entry] of Object.entries(object)) {
				if (SECRET_FIELD.test(key) && typeof entry === 'string' && entry) {
					out[key] = '[redacted]';
					continue;
				}
				// Raw pixels have no signature to recognize, so the field that holds them goes by name.
				if (key === 'base64' && typeof entry === 'string' && entry) {
					out[key] = base64Note(entry);
					continue;
				}
				const clean = walk(entry, depth + 1);
				if (clean !== undefined) out[key] = clean;
			}
			return out;
		} catch (error) {
			return `[unreadable: ${error instanceof Error ? error.message : String(error)}]`;
		} finally {
			// Only ancestors count as circular; a value shared by two branches is written in both.
			seen.delete(object);
		}
	};
	return walk(value, 0) ?? null;
}

/** PixelDoll's own settings with their values; anything else on this origin (other apps may keep credentials there) by
 *  name and size only, like the unsent New character draft, which stays on this device. */
export function storageArea(area: () => Storage) {
	const out: Record<string, string> = {};
	try {
		const storage = area();
		for (let index = 0; index < storage.length; index++) {
			const key = storage.key(index);
			if (key === null) continue;
			const value = storage.getItem(key) ?? '';
			out[key] = !key.startsWith('pixeldoll.')
				? `[not PixelDoll's: ${value.length} characters]`
				: key === workspaceKeys.creatorDraft
					? `[unsent draft: ${value.length} characters]`
					: value;
		}
	} catch (error) {
		out['(unreadable)'] = error instanceof Error ? error.message : String(error);
	}
	return out;
}
