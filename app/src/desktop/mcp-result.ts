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
	const describe = (delivered: number, reason: ImageOmission, fraction?: number) =>
		text(
			withImageDelivery(
				result.data,
				imageDelivery({ request, data: result.data, images, delivered, reason, fraction })
			)
		);
	// Checked before encoding: a status that cannot fit makes the PNG irrelevant.
	if (!fits({ content: [describe(0, 'size_limit', 0.5)] })) return tooLarge();

	let data: string;
	const combine = request.name === 'inspect_item' && images.length > 1;
	const shrink = combine || request.name === 'render_frames' || request.name === 'inspect_item';
	const pages = combine ? images.slice(1).map(({ page }) => page) : [];
	const delivered = combine ? images.length : 1;
	const preview = (data: string, fraction = 1): McpResult => ({
		content: [
			fraction === 1
				? describe(delivered, 'one_image_per_response')
				: text(
						withImageDelivery(result.data, {
							...imageDelivery({ request, data: result.data, images, delivered }),
							scaleFraction: fraction
						})
					),
			{ type: 'image', mimeType: 'image/png', data }
		]
	});
	try {
		data = combine
			? await encodeSheet(images[0].page, 1, pages)
			: await encodeSheet(images[0].page);
		let response = preview(data);
		if (fits(response)) return response;
		if (shrink) {
			const room = Math.max(1, MAX_RESULT_BYTES - (size(response) - data.length));
			let fraction = Math.min(0.9, Math.sqrt(room / data.length) * 0.9);
			for (let attempt = 0; attempt < 7; attempt++, fraction *= 0.65) {
				data = await encodeSheet(images[0].page, fraction, pages);
				response = preview(data, fraction);
				if (fits(response)) return response;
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
	// What the PNG may use once the rest of the response is counted.
	const room = MAX_RESULT_BYTES - (size(preview(data)) - data.length);
	return { content: [describe(0, 'size_limit', Math.max(0, room) / data.length)] };
}

export const mcpError = (error: unknown): McpResult => ({
	content: [text(errorData(error))],
	isError: true
});
