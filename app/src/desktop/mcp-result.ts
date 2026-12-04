import { errorData, type ToolResult } from '../studio/automation/contract.ts';
import { encodeSheet } from '../studio/automation/evidence.ts';

type Content =
	{ type: 'text'; text: string } | { type: 'image'; mimeType: 'image/png'; data: string };

export interface McpResult {
	content: Content[];
	isError?: true;
}

const MAX_RESULT_BYTES = 100 * 1024;
const encoder = new TextEncoder();
const fits = (value: McpResult) => encoder.encode(JSON.stringify(value)).length <= MAX_RESULT_BYTES;
const text = (value: unknown): Content => ({ type: 'text', text: JSON.stringify(value) });

export async function mcpResult(result: ToolResult): Promise<McpResult> {
	const images = result.images ?? [];
	const metadata = text(result.data);
	const omitted = (count: number) =>
		text({
			omittedImages: count,
			next:
				images.length > 1
					? 'Request an evidence index if the tool supports it, or narrow the frames or directions.'
					: 'Request fewer frames or directions, or use a smaller scale.'
		});
	const response: McpResult = {
		content: images.length ? [metadata, omitted(images.length)] : [metadata]
	};
	if (!fits(response))
		return {
			content: [text({ code: 'resultTooLarge', error: 'Reduce the number of requested results.' })],
			isError: true
		};

	const image = images[0];
	if (!image) return response;

	try {
		const png: Content = {
			type: 'image',
			mimeType: 'image/png',
			data: await encodeSheet(image.page)
		};
		const preview: McpResult = {
			content: images.length > 1 ? [metadata, png, omitted(images.length - 1)] : [metadata, png]
		};
		if (fits(preview)) return preview;
	} catch {
		console.warn('PixelDoll could not encode an MCP preview.');
		return {
			content: [
				text({
					code: 'imageEncodingFailed',
					error: 'PixelDoll could not encode the preview. Check the requested frames in Studio.'
				})
			],
			isError: true
		};
	}
	return response;
}

export const mcpError = (error: unknown): McpResult => ({
	content: [text(errorData(error))],
	isError: true
});
