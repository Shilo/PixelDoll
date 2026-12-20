// The Creator gallery: images made on pixellab.ai. It has no REST endpoint; PixelLab's MCP server lists and opens it with
// JSON-RPC tool calls (list_images, get_image), which only read and cost nothing. Its answers are text written for AI
// apps, so the list is parsed leniently: a line it cannot read is skipped.
import { API_BASE, ApiError, classify, errorText, transportError } from './client.ts';
import { beginActivityCall, finishActivityCall, type ActivityContext } from './activity.ts';
import { LIBRARY_PAGE } from './library.ts';
import { LocalizedError } from '../message.ts';

const MCP_URL = new URL('/mcp', API_BASE).href;

export interface GalleryImage {
	/** The job id get_image takes ("gallery:<uuid>"). */
	id: string;
	description: string;
	width?: number;
	height?: number;
}
export interface GalleryPage {
	images: GalleryImage[];
	total: number;
}

const unreadable = () =>
	new LocalizedError(
		'PixelLab’s gallery answered in a way PixelDoll cannot read.',
		'pixelLabArt.error.galleryFormat'
	);

/** list_images' text: "gallery images: 7584 total", then one "  gallery:<id> | description | 24x28[, 3 frames] | date"
 *  line per image. Throws when nothing can be read though the total says this page has images. */
export function parseGalleryList(text: string, offset = 0): GalleryPage {
	const images: GalleryImage[] = [];
	for (const line of text.split(/\r?\n/)) {
		const entry = /^\s*(gallery:[\w-]+)\s*\|(.*)$/i.exec(line);
		if (!entry) continue;
		const parts = entry[2].split('|').map((part) => part.trim());
		const sizeAt = parts.findIndex((part) => /^\d+\s*x\s*\d+\b/i.test(part));
		const size = sizeAt >= 0 ? /^(\d+)\s*x\s*(\d+)/i.exec(parts[sizeAt]) : null;
		images.push({
			id: entry[1],
			// A description may itself hold "|": everything before the size is the description.
			description: parts.slice(0, sizeAt >= 0 ? sizeAt : 1).join(' | '),
			...(size ? { width: Number(size[1]), height: Number(size[2]) } : {})
		});
	}
	const stated = /(\d[\d,]*)\s+total\b/i.exec(text)?.[1];
	const total = stated ? Number(stated.replace(/,/g, '')) : undefined;
	if (total === undefined ? !images.length : !images.length && total > offset) throw unreadable();
	return { images, total: Math.max(total ?? 0, offset + images.length) };
}

interface McpContent {
	type: string;
	text?: string;
	data?: string;
	mimeType?: string;
}

/** One MCP tool call, logged in Activity as free. */
async function callTool(
	key: string,
	name: string,
	args: Record<string, unknown>,
	signal: AbortSignal | undefined,
	context: ActivityContext
): Promise<McpContent[]> {
	if (!key) throw new ApiError(401, 'auth', 'no API key set');
	const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } };
	const activityId = beginActivityCall('POST', MCP_URL, body, { ...context, free: true });
	const timeout = AbortSignal.timeout(120_000);
	let status: number | null = null;
	try {
		const response = await fetch(MCP_URL, {
			method: 'POST',
			credentials: 'omit',
			redirect: 'error', // an authenticated call must not follow an unexpected redirect
			cache: 'no-store',
			headers: {
				authorization: `Bearer ${key}`,
				'content-type': 'application/json',
				accept: 'application/json, text/event-stream'
			},
			body: JSON.stringify(body),
			signal: signal ? AbortSignal.any([signal, timeout]) : timeout
		}).catch((e: unknown) => {
			throw transportError(e);
		});
		status = response.status;
		const text = await response.text().catch((e: unknown) => {
			throw transportError(e, response.status);
		});
		if (!response.ok)
			throw new ApiError(
				status,
				classify(status),
				`POST /mcp -> ${status}: ${errorText(text.slice(0, 500))}`,
				text.slice(0, 500)
			);
		const reply = jsonRpcReply(text);
		if (reply.error || !reply.result || reply.result.isError) {
			const detail =
				reply.error?.message ??
				reply.result?.content?.find((item) => item.type === 'text')?.text ??
				'';
			throw new LocalizedError(
				`PixelLab’s gallery could not answer: ${detail}`,
				'pixelLabArt.error.gallery',
				{ error: detail.slice(0, 200) }
			);
		}
		finishActivityCall(activityId, status, true);
		return reply.result.content ?? [];
	} catch (e) {
		finishActivityCall(activityId, status, false);
		throw e;
	}
}

interface JsonRpcReply {
	result?: { content?: McpContent[]; isError?: boolean };
	error?: { message?: string };
}
/** The JSON-RPC answer: plain JSON, or the one "data:" event of a text/event-stream. */
function jsonRpcReply(text: string): JsonRpcReply {
	const events = text
		.split(/\r?\n/)
		.filter((line) => line.startsWith('data:'))
		.map((line) => line.slice(5).trim());
	for (const candidate of events.length ? events : [text]) {
		try {
			const value = JSON.parse(candidate) as JsonRpcReply & { id?: unknown };
			if (value && typeof value === 'object' && ('result' in value || 'error' in value))
				return value;
		} catch {
			// Not JSON: another event, or an unreadable answer reported below.
		}
	}
	throw unreadable();
}

export async function listGallery(
	key: string,
	offset = 0,
	signal?: AbortSignal,
	context: ActivityContext = {}
): Promise<GalleryPage> {
	const content = await callTool(key, 'list_images', { limit: LIBRARY_PAGE, offset }, signal, {
		label: 'Browse gallery',
		background: false,
		...context
	});
	return parseGalleryList(
		content
			.filter((item) => item.type === 'text')
			.map((item) => item.text ?? '')
			.join('\n'),
		offset
	);
}

/** A gallery image's first frame, as PNG. One frame is all PixelDoll uses: an item is one picture per facing. */
async function firstFrame(
	key: string,
	id: string,
	signal: AbortSignal | undefined,
	context: ActivityContext
) {
	const content = await callTool(key, 'get_image', { job_id: id }, signal, context);
	const frame = content.find((item) => item.type === 'image' && item.data);
	if (!frame?.data) throw unreadable();
	const bytes = Uint8Array.from(atob(frame.data), (char) => char.charCodeAt(0));
	return new Blob([bytes], { type: frame.mimeType ?? 'image/png' });
}

// Each image needs its own call, so the list reads at most two at a time, and each once per session.
const frames = new Map<string, Promise<Blob>>();
/** Another account's images are never reused. */
export const forgetGalleryFrames = () => frames.clear();
const waiting: { id: string; go: () => void }[] = [];
let reading = 0;
/** Moves the read of `id` to the front, when it is waiting. */
function promote(id: string) {
	const at = waiting.findIndex((entry) => entry.id === id);
	if (at > 0) waiting.unshift(...waiting.splice(at, 1));
}
async function inTurn<T>(
	id: string,
	first: boolean,
	signal: AbortSignal | undefined,
	read: () => Promise<T>
): Promise<T> {
	while (reading >= 2)
		await new Promise<void>((go) => {
			waiting.push({ id, go });
			if (first) promote(id);
		});
	reading++;
	try {
		signal?.throwIfAborted();
		return await read();
	} finally {
		reading--;
		waiting.shift()?.go();
	}
}

/** A gallery image's first frame, read once per session; a failed or abandoned read is tried again next time. `first`:
 *  the image picked, read before thumbnails still waiting. */
export function galleryFrame(
	key: string,
	id: string,
	signal?: AbortSignal,
	context: ActivityContext = {},
	first = false
): Promise<Blob> {
	let frame = frames.get(id);
	if (frame && first) promote(id);
	if (!frame) {
		frame = readGalleryFrame(key, id, signal, context, first);
		frames.set(id, frame);
		frame.catch(() => {
			if (frames.get(id) === frame) frames.delete(id);
		});
	}
	return frame;
}

/** A fresh read for callers that need to bind the downloaded image to a captured account. */
export function readGalleryFrame(
	key: string,
	id: string,
	signal?: AbortSignal,
	context: ActivityContext = {},
	first = true
) {
	return inTurn(id, first, signal, () =>
		firstFrame(key, id, signal, { label: 'Open gallery image', background: false, ...context })
	);
}
