import { AgentError, errorData, type ToolResult } from '../studio/automation/contract.ts';
import { encodeSheet } from '../studio/automation/evidence.ts';
import {
	imageDelivery,
	withImageDelivery,
	type DeliveryRequest,
	type ImageOmission
} from '../studio/automation/imageDelivery.ts';

type Content =
	{ type: 'text'; text: string } | { type: 'image'; mimeType: 'image/png'; data: string };

export interface McpResult {
	content: Content[];
	isError?: true;
}

const MAX_RESULT_BYTES = 100 * 1024;
const encoder = new TextEncoder();
const size = (value: McpResult) => encoder.encode(JSON.stringify(value)).length;
const fits = (value: McpResult) => size(value) <= MAX_RESULT_BYTES;
const text = (value: unknown): Content => ({ type: 'text', text: JSON.stringify(value) });
const tooLarge = (): McpResult =>
	mcpError(
		new AgentError(
			'The result is larger than one reply can carry. Ask for less: a smaller limit or page, fewer frames or directions, or a lower scale.'
		)
	);

/** One MCP response: the tool's JSON with its image delivery status first, then at most the first sheet as a PNG. */
export async function mcpResult(result: ToolResult, request: DeliveryRequest): Promise<McpResult> {
	const images = result.images ?? [];
	if (!images.length) {
		const response: McpResult = { content: [text(result.data)] };
		return fits(response) ? response : tooLarge();
	}
	const describe = (
		delivered: number,
		reason: ImageOmission,
		fraction?: number,
		retryAtSourceScale = false
	) =>
		text(
			withImageDelivery(
				result.data,
				imageDelivery({
					request,
					data: result.data,
					images: retryAtSourceScale ? images.map((image) => ({ ...image, scale: 1 })) : images,
					delivered,
					reason,
					fraction
				})
			)
		);
	// Checked before encoding: a status that cannot fit makes the PNG irrelevant.
	if (!fits({ content: [describe(0, 'size_limit', 0.5)] })) return tooLarge();

	let data: string;
	const combine = request.name === 'inspect_item' && images.length > 1;
	const shrink = combine || request.name === 'render_frames' || request.name === 'inspect_item';
	const pages = combine ? images.slice(1).map(({ page }) => page) : [];
	const delivered = combine ? images.length : 1;
	const preview = (data: string, maxScale?: number): McpResult => ({
		content: [
			maxScale === undefined
				? describe(delivered, 'one_image_per_response')
				: text(
						withImageDelivery(result.data, {
							...imageDelivery({ request, data: result.data, images, delivered }),
							effectiveScales: [images[0].page, ...pages].map(({ scale }) =>
								Math.min(scale, maxScale)
							)
						})
					),
			{ type: 'image', mimeType: 'image/png', data }
		]
	});
	const original = images[0].page;
	let fraction: number;
	try {
		data = await encodeSheet(original, pages);
		const response = preview(data);
		if (fits(response)) return response;
		const room = Math.max(0, MAX_RESULT_BYTES - (size(response) - data.length));
		fraction = room / data.length;
		if (shrink) {
			const max = Math.max(original.scale, ...pages.map(({ scale }) => scale));
			// Repaint at whole multiples of a source pixel so even isolated pixels stay visible.
			for (
				let scale = Math.min(max - 1, Math.max(1, Math.floor(max * Math.sqrt(fraction))));
				scale >= 1;
				scale--
			) {
				const atScale = (page: typeof original) => ({
					...page,
					scale: Math.min(page.scale, scale)
				});
				const smaller = preview(await encodeSheet(atScale(original), pages.map(atScale)), scale);
				if (fits(smaller)) return smaller;
			}
		}
	} catch {
		console.warn('PixelDoll could not encode an MCP preview.');
		return mcpError(
			new AgentError(
				'PixelDoll could not encode the preview image. Try again with fewer frames or a lower scale.',
				'failed'
			)
		);
	}
	return { content: [describe(0, 'size_limit', fraction, shrink)] };
}

export const mcpError = (error: unknown): McpResult => ({
	content: [text(errorData(error))],
	isError: true
});
