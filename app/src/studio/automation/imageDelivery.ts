// What an adapter actually handed the model, stated in the primary result. A tool can succeed while its PNG stays behind
// (size cap, one image per MCP response, a text-only transport), and an agent must not describe art it never received.
import type { Json } from './contract.ts';
import type { Evidence } from './evidence.ts';
import { toolInputProperties } from './toolCatalog.ts';

export type ImageOmission =
	/** The PNG did not fit the adapter's response limit. */
	| 'size_limit'
	/** The adapter returns one sheet per response; the others need imageIndex. */
	| 'one_image_per_response'
	/** The transport carries text only (WebMCP today). */
	| 'text_only_transport'
	/** The caller did not ask for image data (browser console without imageData). */
	| 'not_requested';

export interface ImageDelivery {
	[key: string]: Json;
	/** delivered: every sheet this call produced is in the response; partial: some; omitted: none. */
	status: 'delivered' | 'partial' | 'omitted';
	/** PNGs in this response. */
	delivered: number;
	/** Sheets this call produced. */
	produced: number;
	/** Pages in the call's evidence list, for imageIndex paging. */
	pageCount: number;
	/** The evidence index of the first sheet this response carries or describes. */
	imageIndex: number;
	/** The next page to request with imageIndex and otherwise identical arguments, or null. */
	nextImageIndex: number | null;
	reason: ImageOmission | null;
	/** A smaller request that should fit, for the same target: same tool, same arguments except the ones it reduces. */
	retry: { tool: string; arguments: Json } | null;
	note: string;
}

export interface DeliveryRequest {
	name: string;
	arguments: unknown;
}

const NOTES: Record<ImageDelivery['status'], string> = {
	delivered:
		'Every PNG sheet this call produced was delivered to your client. If your model cannot view images, do not describe them; ask the user to look in Studio.',
	partial:
		'You received only some sheets. Request the others with imageIndex before describing them.',
	omitted:
		'No image reached you. Do not describe the art or report a visual review until a sheet is delivered.'
};

const record = (value: unknown): Record<string, Json> =>
	value && typeof value === 'object' && !Array.isArray(value)
		? (structuredClone(value) as Record<string, Json>)
		: {};

/** Frames and directions a sheet shows, read from its own labels so the hint names exactly what it reduces. */
function shown(image: Evidence) {
	const { page } = image;
	const frameRow = page.axes.rows === 'frame';
	const frames = frameRow
		? page.rows.map(({ label }) => Number(label.replace(/^frame /, '')))
		: page.axes.columns === 'frame'
			? page.columns.map(Number)
			: [];
	const directions = frameRow
		? page.columns
		: page.axes.rows === 'direction'
			? page.rows.map(({ label }) => label)
			: [];
	return {
		frames: frames.filter((frame) => Number.isInteger(frame) && frame >= 0),
		directions
	};
}

/** Share of the measured room a retried sheet may use: its response repeats the status and evidence labels, whose length
 *  the omitted response cannot measure exactly. */
const HEADROOM = 0.9;

/** The smallest change that should bring one sheet under `fraction` of its current size, or null when the tool cannot ask
 *  for less. Scale goes first (it keeps every frame), then frames, then directions. imageIndex stays, so the retry asks
 *  for the same page rather than the first one. */
export function smallerRequest(
	request: DeliveryRequest,
	image: Evidence,
	fraction: number
): ImageDelivery['retry'] {
	const supported = toolInputProperties(request.name);
	const base = record(request.arguments);
	const share = Math.max(0, fraction) * HEADROOM;
	const keep = (count: number) => Math.max(1, Math.min(count - 1, Math.floor(count * share)));
	const retry = (change: Record<string, Json>) => ({
		tool: request.name,
		arguments: { ...base, ...change }
	});
	if (supported.has('scale') && image.scale > 1)
		// Area grows with the square of the scale.
		return retry({
			scale: Math.min(image.scale - 1, Math.max(1, Math.floor(image.scale * Math.sqrt(share))))
		});
	const { frames, directions } = shown(image);
	if (supported.has('frames') && frames.length > 1)
		return retry({ frames: frames.slice(0, keep(frames.length)) });
	if (supported.has('directions') && directions.length > 1)
		return retry({ directions: directions.slice(0, keep(directions.length)) });
	return null;
}

/** The status of one response: `delivered` PNGs of `images`, starting at the first. */
export function imageDelivery(o: {
	request: DeliveryRequest;
	data: Json;
	images: readonly Evidence[];
	delivered: number;
	reason?: ImageOmission;
	/** For a size omission: the share of the first sheet's encoded size that would fit. */
	fraction?: number;
}): ImageDelivery {
	const { request, images, delivered } = o;
	const pages = record(o.data).evidence;
	const paged = toolInputProperties(request.name).has('imageIndex');
	const requested = record(request.arguments).imageIndex;
	const imageIndex = paged && typeof requested === 'number' ? requested : 0;
	const pageCount = Array.isArray(pages) ? pages.length : images.length;
	const status = delivered >= images.length ? 'delivered' : delivered ? 'partial' : 'omitted';
	const reason = status === 'delivered' ? null : (o.reason ?? null);
	const next = imageIndex + delivered;
	const retry =
		reason === 'size_limit' && !delivered && images[0]
			? smallerRequest(request, images[0], o.fraction ?? 0.5)
			: null;
	const retryArgs = record(retry?.arguments);
	const asked = record(request.arguments);
	const reduces = (key: string) =>
		key in retryArgs && JSON.stringify(retryArgs[key]) !== JSON.stringify(asked[key]);
	// Fewer frames or directions can change which sheets a tool draws, and so their order.
	const renumbers =
		imageIndex > 0 && (reduces('frames') || reduces('directions'))
			? ` The retry keeps imageIndex ${imageIndex}, but fewer frames or directions can renumber pages: check the evidence labels before describing it.`
			: '';
	return {
		status,
		delivered,
		produced: images.length,
		pageCount,
		imageIndex,
		nextImageIndex: paged && delivered && next < pageCount ? next : null,
		reason,
		retry,
		note:
			(reason === 'text_only_transport'
				? `${NOTES.omitted} This connection carries text only. PixelDoll shows the sheets in Studio for the user.`
				: status === 'partial' && !paged
					? 'You received only the first sheet. The user can see the others in Studio.'
					: NOTES[status]) + renumbers
	};
}

/** Puts the status beside the tool's own fields, so the first thing an agent reads says what it received. */
export function withImageDelivery(data: Json, delivery: ImageDelivery): Json {
	return data && typeof data === 'object' && !Array.isArray(data)
		? { ...data, imageDelivery: delivery }
		: { result: data, imageDelivery: delivery };
}
