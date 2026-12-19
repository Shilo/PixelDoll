import { expect, test, vi } from 'vitest';
import { mcpResult } from '../../src/desktop/mcp-result.ts';
import { encodeSheet, type Evidence } from '../../src/studio/automation/evidence.ts';
import { imageDelivery, smallerRequest } from '../../src/studio/automation/imageDelivery.ts';
import { presentResult } from '../../src/studio/automation/presentResult.ts';

vi.mock('../../src/studio/automation/evidence.ts', () => ({ encodeSheet: vi.fn() }));

test('a short Try On quote explains model availability without repeating the request', () => {
	const input = { prompt: 'A green hat', dryRun: true, count: 3 };
	const result = presentResult('create_try_on_looks', input, undefined, {
		data: {
			dryRun: true,
			modelGuidance: {
				resolvedModel: 'Pro',
				options: [
					{
						id: 'pro-flash',
						eligible: false,
						counts: [2, 4],
						ineligibleReason: 'Choose 2 or 4 looks.'
					},
					{
						id: 'pro',
						eligible: true,
						minimumTier: 1,
						approxMaxUsd: 0.05,
						usdBasis: 'credits',
						retry: { ...input, model: 'pro' }
					}
				]
			}
		}
	});
	expect(result.data).toEqual({
		dryRun: true,
		resolvedModel: 'Pro',
		models: [
			{
				id: 'pro-flash',
				eligible: false,
				counts: [2, 4],
				ineligibleReason: 'Choose 2 or 4 looks.'
			},
			{
				id: 'pro',
				eligible: true,
				minimumTier: 1,
				approxMaxUsd: 0.05,
				usdBasis: 'credits',
				retryWith: { model: 'pro' }
			}
		]
	});
});

const image: Evidence = {
	label: 'Preview',
	width: 1,
	height: 1,
	scale: 1,
	page: {
		label: 'Preview',
		kind: 'frames',
		axes: { rows: 'frame', columns: 'direction' },
		rows: [],
		columns: [],
		crop: { x: 0, y: 0, w: 1, h: 1 },
		scale: 1
	}
};

test('reports an image encoding failure separately from a size-based omission', async () => {
	vi.mocked(encodeSheet).mockRejectedValueOnce(new Error('Internal encoder details'));
	const result = await mcpResult(
		{ data: { characterId: 'rig-demo' }, images: [image] },
		{ name: 'render_frames', arguments: { clipId: 'walk' } }
	);
	expect(result.isError).toBe(true);
	expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({
		code: 'failed',
		error: expect.stringContaining('could not encode the preview')
	});
	expect(JSON.stringify(result)).not.toContain('Internal encoder details');
});

/** A Move review sheet: rows are directions, columns are frames, as render_frames draws them. */
const review = (scale: number, directions: string[], frames: number[]): Evidence => ({
	label: 'Hero: walk review',
	width: 1,
	height: 1,
	scale,
	page: {
		label: 'Hero: walk review',
		kind: 'frames',
		axes: { rows: 'direction', columns: 'frame' },
		rows: directions.map((label) => ({ label, cells: [] })),
		columns: frames.map(String),
		crop: { x: 0, y: 0, w: 1, h: 1 },
		scale
	}
});
const reviewRequest = {
	name: 'render_frames',
	arguments: { characterId: 'rig-hero', clipId: 'walk', review: true, imageIndex: 0 }
};

test('shrinks a large frame sheet in the same reply without changing the requested page', async () => {
	const sheet = review(4, ['east', 'west'], [0, 1, 2]);
	vi.mocked(encodeSheet).mockClear();
	vi.mocked(encodeSheet).mockResolvedValueOnce('A'.repeat(120_000)).mockResolvedValueOnce('png');
	const result = await mcpResult({ data: { evidence: [{}] }, images: [sheet] }, reviewRequest);
	expect(encodeSheet).toHaveBeenNthCalledWith(2, { ...sheet.page, scale: 3 }, []);
	expect(result.content[1]).toMatchObject({ type: 'image', data: 'png' });
	expect(JSON.parse((result.content[0] as { text: string }).text).imageDelivery).toMatchObject({
		status: 'delivered',
		effectiveScales: [3],
		imageIndex: 0,
		nextImageIndex: null
	});
});

test('delivers both item views in one PNG', async () => {
	const worn = review(2, ['east'], [0]);
	vi.mocked(encodeSheet).mockResolvedValueOnce('combined');
	const response = await mcpResult(
		{ data: { evidence: [{}, {}] }, images: [image, worn] },
		{ name: 'inspect_item', arguments: {} }
	);
	expect(encodeSheet).toHaveBeenLastCalledWith(image.page, [worn.page]);
	expect(response.content[1]).toMatchObject({ data: 'combined' });
	expect(JSON.parse((response.content[0] as { text: string }).text).imageDelivery).toMatchObject({
		status: 'delivered',
		nextImageIndex: null
	});
});

test('names a smaller request for the same review: scale first, then frames, then directions', () => {
	// imageIndex stays, so the retry asks for the same page; the fraction keeps headroom for the retried response's text.
	const target = { characterId: 'rig-hero', clipId: 'walk', review: true, imageIndex: 0 };
	const all = ['south', 'east', 'north', 'west'];
	expect(smallerRequest(reviewRequest, review(4, all, [0, 1, 2, 3]), 0.3)).toEqual({
		tool: 'render_frames',
		arguments: { ...target, scale: 2 }
	});
	expect(smallerRequest(reviewRequest, review(1, all, [0, 1, 2, 3, 4, 5]), 0.6)).toEqual({
		tool: 'render_frames',
		arguments: { ...target, frames: [0, 1, 2] }
	});
	expect(smallerRequest(reviewRequest, review(1, all, [3]), 0.1)).toEqual({
		tool: 'render_frames',
		arguments: { ...target, directions: ['south'] }
	});
	expect(smallerRequest(reviewRequest, review(1, ['south'], [3]), 0.1)).toBeNull();
	// review_stopped_move takes neither scale nor frames: it pages with frameOffset instead.
	expect(
		smallerRequest({ name: 'review_stopped_move', arguments: {} }, review(4, all, [0, 1]), 0.1)
	).toBeNull();
});

test('reports delivered, partial and omitted sheets with paging and text-only transports', () => {
	const sheets = [review(2, ['south'], [0, 1]), review(2, ['east'], [0, 1])];
	const data = { evidence: [{}, {}, {}] };
	const request = { name: 'render_frames', arguments: { clipId: 'walk' } };
	expect(
		imageDelivery({ request, data, images: sheets, delivered: 1, reason: 'one_image_per_response' })
	).toMatchObject({
		status: 'partial',
		delivered: 1,
		produced: 2,
		pageCount: 3,
		imageIndex: 0,
		nextImageIndex: 1,
		reason: 'one_image_per_response',
		retry: null
	});
	expect(
		imageDelivery({
			request: { ...request, arguments: { clipId: 'walk', imageIndex: 2 } },
			data,
			images: sheets.slice(0, 1),
			delivered: 1
		})
	).toMatchObject({ status: 'delivered', imageIndex: 2, nextImageIndex: null, reason: null });
	const webmcp = imageDelivery({
		request,
		data,
		images: sheets,
		delivered: 0,
		reason: 'text_only_transport'
	});
	expect(webmcp).toMatchObject({
		status: 'omitted',
		delivered: 0,
		nextImageIndex: null,
		retry: null
	});
	expect(webmcp.note).toMatch(/text only/);
	expect(
		imageDelivery({
			request,
			data,
			images: sheets,
			delivered: 0,
			reason: 'size_limit',
			fraction: 0.3
		})
	).toMatchObject({
		status: 'omitted',
		reason: 'size_limit',
		retry: { tool: 'render_frames', arguments: { clipId: 'walk', scale: 1 } }
	});
	// A later page keeps its index, and the note warns when fewer frames can renumber pages.
	const later = imageDelivery({
		request: { ...request, arguments: { clipId: 'walk', imageIndex: 2 } },
		data,
		images: [review(1, ['south'], [0, 1, 2, 3])],
		delivered: 0,
		reason: 'size_limit',
		fraction: 0.5
	});
	expect(later.retry).toEqual({
		tool: 'render_frames',
		arguments: { clipId: 'walk', imageIndex: 2, frames: [0] }
	});
	expect(later.note).toMatch(/renumber/);
});

test('a sheet still too large after shrinking is omitted in the primary result with a smaller request', async () => {
	vi.mocked(encodeSheet).mockClear();
	vi.mocked(encodeSheet)
		.mockResolvedValueOnce('a'.repeat(200 * 1024))
		.mockResolvedValueOnce('a'.repeat(120 * 1024))
		.mockResolvedValueOnce('a'.repeat(110 * 1024));
	const result = await mcpResult(
		{
			data: { characterId: 'rig-hero', evidence: [{}] },
			images: [review(4, ['south'], [0, 1, 2, 3, 4])]
		},
		reviewRequest
	);
	expect(vi.mocked(encodeSheet).mock.calls.map(([page]) => page.scale)).toEqual([4, 2, 1]);
	vi.mocked(encodeSheet).mockReset();
	expect(result.isError).toBeUndefined();
	expect(result.content).toHaveLength(1);
	const primary = JSON.parse((result.content[0] as { text: string }).text);
	expect(primary).toMatchObject({
		characterId: 'rig-hero',
		imageDelivery: {
			status: 'omitted',
			delivered: 0,
			reason: 'size_limit',
			retry: { tool: 'render_frames', arguments: { clipId: 'walk', review: true, frames: [0, 1] } }
		}
	});
});

test('a result over the reply cap is a coded refusal that says how to ask for less', async () => {
	const result = await mcpResult(
		{ data: { entries: 'x'.repeat(101 * 1024) } },
		{ name: 'inspect_character', arguments: {} }
	);
	expect(result.isError).toBe(true);
	expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({
		code: 'invalid',
		error: expect.stringContaining('smaller limit or page')
	});
});
