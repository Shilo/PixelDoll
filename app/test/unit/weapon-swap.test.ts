import { afterEach, expect, test, vi } from 'vitest';
import { makeImg, bytesToBase64, type Img } from '../../src/lib/image/png.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { sha256, stableStringify } from '../../src/lib/image/hash.ts';
import type { InpaintV3 } from '../../src/lib/pixellab/routes.ts';

const controls = vi.hoisted(() => ({
	approved: '',
	approvedHash: '',
	sourceApproved: '',
	sourceApprovedHash: '',
	recipeApproved: '',
	recipeApprovedHash: '',
	prior: undefined as unknown,
	jobs: new Map<string, unknown>(),
	blobs: new Map<string, Blob>(),
	receipts: new Map<string, string>(),
	exportDisarm: vi.fn(),
	exportCompletionDisarm: vi.fn(),
	dispatch: vi.fn(),
	export: vi.fn()
}));
vi.mock('../../src/lib/image/hash.ts', async (original) => {
	const real = await original<typeof import('../../src/lib/image/hash.ts')>();
	return {
		...real,
		sha256: (data: Uint8Array | ArrayBuffer | string) =>
			typeof data === 'string' && data === controls.approved
				? Promise.resolve(controls.approvedHash)
				: typeof data === 'string' && data === controls.sourceApproved
					? Promise.resolve(controls.sourceApprovedHash)
					: typeof data === 'string' && data === controls.recipeApproved
						? Promise.resolve(controls.recipeApprovedHash)
						: real.sha256(data)
	};
});
vi.mock('../../src/ui/motion-lab/weapon-aware.ts', async (original) => {
	const real = await original<typeof import('../../src/ui/motion-lab/weapon-aware.ts')>();
	return {
		...real,
		exportDisarm: () => {
			controls.exportDisarm();
			return Promise.resolve(controls.prior);
		},
		exportCompletionDisarm: () => {
			controls.exportCompletionDisarm();
			return Promise.resolve(controls.prior);
		}
	};
});
vi.mock('../../src/lib/store/db.ts', () => ({
	get: async (_store: string, id: string) => controls.jobs.get(id),
	getBlob: async (sha: string) => controls.blobs.get(sha)
}));
vi.mock('../../src/ui/motion-lab/fixed-inpaint.ts', () => ({
	dispatchFixedInpaint: (...args: unknown[]) => controls.dispatch(...args),
	readFixedInpaint: (key: string) => JSON.parse(controls.receipts.get(key) ?? 'null'),
	exportFixedInpaint: (key: string) => controls.export(key)
}));
import {
	DISARM_PACKET_SHA256,
	COMPLETION_DISARM_PACKET_SHA256
} from '../../src/ui/motion-lab/weapon-aware.ts';
import {
	SWAP_KEY,
	SWAP_PACKET_SHA256,
	COMPLETION_SWAP_KEY,
	COMPLETION_SWAP_PACKET_SHA256,
	BODY_STAR_RECIPE_SHA256,
	readSwap,
	readCompletionSwap,
	exportCompletionSwap,
	parseSwapPacket,
	submitSwap,
	type SwapPacket
} from '../../src/ui/motion-lab/weapon-swap.ts';
import {
	AXIS_REPAIR_KEY,
	AXIS_REPAIR_PACKET_SHA256,
	AXIS_CALIBRATION_SHA256,
	readAxisRepair,
	exportAxisRepair
} from '../../src/ui/motion-lab/weapon-axis-repair.ts';

type Prior = {
	probe: {
		callId: string;
		jobId: string;
		packet: {
			canonicalHash: string;
			gridSha256: string;
			indices: number[];
			frames: {
				index: number;
				weaponMask: string;
				bodyMask: string;
				unknownMask: string;
				grip: { x: number; y: number };
			}[];
		};
	};
	job: { id: string; state: string; inputs: string[] };
	images: { sha: string; png: string }[];
};
afterEach(() => {
	controls.approved = '';
	controls.approvedHash = '';
	controls.sourceApproved = '';
	controls.sourceApprovedHash = '';
	controls.recipeApproved = '';
	controls.recipeApprovedHash = '';
	controls.prior = undefined;
	controls.jobs.clear();
	controls.blobs.clear();
	controls.receipts.clear();
	controls.exportDisarm.mockClear();
	controls.exportCompletionDisarm.mockClear();
	controls.dispatch.mockReset();
	controls.export.mockReset();
});
function put(grid: Img, cell: Img, index: number, cols = 2) {
	for (let y = 0; y < 144; y++)
		grid.data.set(
			cell.data.subarray(y * 144 * 4, (y + 1) * 144 * 4),
			((Math.floor(index / cols) * 144 + y) * grid.w + (index % cols) * 144) * 4
		);
}
function black() {
	const image = makeImg(144, 144);
	for (let p = 0; p < 144 * 144; p++) image.data[p * 4 + 3] = 255;
	return image;
}
const set = (image: Img, x: number, y: number, value = 255) =>
	image.data.set([value, value, value, 255], (y * image.w + x) * 4);
const base64 = async (image: Img) => bytesToBase64(await encodePngBytes(image));
async function buildFixture() {
	const input = makeImg(288, 288),
		bare = makeImg(288, 288),
		mask = makeImg(288, 288),
		frames: SwapPacket['frames'] = [],
		sources: Img[] = [],
		bodies: Img[] = [],
		masks: { weapon: Img; body: Img; unknown: Img; edit: Img }[] = [];
	for (const [i, index] of [1, 3, 4, 6].entries()) {
		const source = makeImg(144, 144);
		for (let y = 40; y < 110; y++)
			for (let x = 50; x < 75; x++) source.data.set([0, 100 + i * 20, 0, 255], (y * 144 + x) * 4);
		for (let y = 50; y < 95; y++)
			for (let x = 80; x < 83; x++) source.data.set([100, 60, 20, 255], (y * 144 + x) * 4);
		source.data.set([40, 30, 20, 255], (75 * 144 + 78) * 4);
		const body = structuredClone(source);
		for (let y = 50; y < 95; y++)
			for (let x = 80; x < 83; x++) body.data.fill(0, (y * 144 + x) * 4, (y * 144 + x + 1) * 4);
		// The old foreground weapon corridor may overlap new bare anatomy, particularly frame6.
		if (index === 6) body.data.set([0, 160, 0, 255], (60 * 144 + 80) * 4);
		const weapon = black(),
			known = black(),
			unknown = black(),
			edit = black();
		for (let p = 0; p < 144 * 144; p++)
			if (source.data[p * 4 + 3]) {
				const x = p % 144,
					y = (p / 144) | 0;
				if (x >= 80 && x < 83) {
					set(weapon, x, y);
					set(edit, x, y);
				} else if (x === 78) set(unknown, x, y);
				else set(known, x, y);
			}
		set(edit, 85, 60);
		const src = await encodePngBytes(source),
			frozen = await encodePngBytes(body);
		frames.push({
			index,
			png: bytesToBase64(src),
			sha256: await sha256(src),
			rgbaSha256: await sha256(new Uint8Array(source.data)),
			weaponMask: await base64(weapon),
			bodyMask: await base64(known),
			unknownMask: await base64(unknown),
			editMask: await base64(edit),
			grip: { x: 79.5, y: 60.5 },
			frozenBase: {
				png: bytesToBase64(frozen),
				sha256: await sha256(frozen),
				rgbaSha256: await sha256(new Uint8Array(body.data))
			}
		});
		put(input, source, i);
		put(bare, body, i);
		put(mask, edit, i);
		sources.push(source);
		bodies.push(body);
		masks.push({ weapon, body: known, unknown, edit });
	}
	const inputBytes = await encodePngBytes(input),
		bareBytes = await encodePngBytes(bare),
		maskBytes = await encodePngBytes(mask);
	const packet: SwapPacket = {
		version: 1,
		kind: 'weapon-aware-swap',
		cell: 144,
		cols: 2,
		indices: [1, 3, 4, 6],
		frames,
		sourceDisarmJobId: 'synthetic-disarm-receipt',
		sourceDisarmResultSha: await sha256(bareBytes),
		sourceDisarmCallId: 'synthetic-disarm-call',
		sourceArmedPacketCanonicalHash: DISARM_PACKET_SHA256,
		gridSha256: await sha256(inputBytes),
		maskSha256: await sha256(maskBytes),
		canonicalHash: SWAP_PACKET_SHA256,
		request: {
			description: 'One synthetic hatchet swap.',
			seed: 733,
			no_background: true,
			inpainting_image: {
				image: { type: 'base64', base64: bytesToBase64(inputBytes) },
				size: { width: 288, height: 288 }
			},
			mask_image: {
				image: { type: 'base64', base64: bytesToBase64(maskBytes) },
				size: { width: 288, height: 288 }
			}
		}
	};
	const prior: Prior = {
		probe: {
			callId: packet.sourceDisarmCallId,
			jobId: packet.sourceDisarmJobId,
			packet: {
				canonicalHash: DISARM_PACKET_SHA256,
				gridSha256: packet.gridSha256,
				indices: [1, 3, 4, 6],
				frames: frames.map((f) => ({
					index: f.index,
					weaponMask: f.weaponMask,
					bodyMask: f.bodyMask,
					unknownMask: f.unknownMask,
					grip: { ...f.grip }
				}))
			}
		},
		job: { id: packet.sourceDisarmJobId, state: 'done', inputs: [packet.gridSha256] },
		images: [{ sha: packet.sourceDisarmResultSha, png: bytesToBase64(bareBytes) }]
	};
	return { packet, prior, input, bare, sources, bodies, masks };
}

// Each case owns its bytes. Exercise pinned packets and independently mutable receipts or assets.
let template: ReturnType<typeof buildFixture> | undefined;
async function fixture() {
	template ??= buildFixture();
	const { packet, prior, input, bare, sources, bodies, masks } = structuredClone(await template);
	controls.prior = prior;
	controls.dispatch.mockResolvedValue({
		version: 1,
		packet,
		callId: 'synthetic-swap-call',
		jobId: 'synthetic-swap-receipt'
	});
	const review = () => {
		controls.approved = stableStringify({ ...packet, canonicalHash: undefined });
		controls.approvedHash = SWAP_PACKET_SHA256;
	};
	review();
	const reviewSource = () => {
		controls.sourceApproved = stableStringify({ ...prior.probe.packet, canonicalHash: undefined });
		controls.sourceApprovedHash = DISARM_PACKET_SHA256;
	};
	reviewSource();
	return { packet, prior, input, bare, sources, bodies, masks };
}
const noDispatch = () => expect(controls.dispatch).not.toHaveBeenCalled();

async function completionFixture() {
	const f = await fixture(),
		{ packet, prior, sources, bodies, masks } = f,
		indices = [0, 2, 5, 7],
		grid = makeImg(432, 288),
		mask = makeImg(432, 288),
		originalGrid = makeImg(432, 288),
		designGrid = makeImg(288, 288),
		originals: Img[] = [],
		recipeFrames: NonNullable<SwapPacket['bodyRecipe']>['frames'] = [];
	packet.indices = indices;
	packet.cols = 3;
	packet.request.seed = 736;
	packet.canonicalHash = COMPLETION_SWAP_PACKET_SHA256;
	packet.sourceArmedPacketCanonicalHash = COMPLETION_DISARM_PACKET_SHA256;
	prior.probe.packet.indices = [...indices];
	prior.probe.packet.canonicalHash = COMPLETION_DISARM_PACKET_SHA256;
	bodies[0].data.set([0, 160, 0, 255], (85 * 144 + 88) * 4);
	put(f.bare, bodies[0], 0);
	const bareBytes = await encodePngBytes(f.bare);
	packet.sourceDisarmResultSha = await sha256(bareBytes);
	prior.images = [{ sha: packet.sourceDisarmResultSha, png: bytesToBase64(bareBytes) }];
	const exportContract = {
		bodyCell: [80, 80],
		bodyPivot: [40, 75],
		heldCell: [112, 112],
		heldPivot: [56, 91]
	};
	for (const [i, index] of indices.entries()) {
		const frame = packet.frames[i],
			actual = bodies[i],
			original = makeImg(144, 144),
			hand = black(),
			star = makeImg(144, 144);
		frame.index = index;
		prior.probe.packet.frames[i].index = index;
		if (i === 0) {
			frame.grip = { x: 37.5, y: 45.5 };
			prior.probe.packet.frames[i].grip = { ...frame.grip };
		}
		for (let p = 0; p < 144 * 144; p++) {
			const q = p * 4,
				x = p % 144,
				y = Math.floor(p / 144),
				inside = Math.hypot(x + 0.5 - frame.grip.x, y + 0.5 - frame.grip.y) <= 8;
			if (masks[i].body.data[q]) original.data.set(sources[i].data.subarray(q, q + 4), q);
			if (inside) set(hand, x, y);
			const from = masks[i].body.data[q] || inside ? actual : original;
			star.data.set(from.data.subarray(q, q + 4), q);
			set(
				masks[i].edit,
				x,
				y,
				Number(
					!!masks[i].weapon.data[q] ||
						(!sources[i].data[q + 3] &&
							x >= 16 &&
							x < 128 &&
							y >= 16 &&
							y < 128 &&
							Math.hypot(x + 0.5 - frame.grip.x, y + 0.5 - frame.grip.y) <= 40)
				) * 255
			);
		}
		const starBytes = await encodePngBytes(star),
			actualBytes = await encodePngBytes(actual),
			originalBytes = await encodePngBytes(original),
			handBytes = await encodePngBytes(hand),
			delta: NonNullable<SwapPacket['bodyRecipe']>['frames'][number]['delta'] = [];
		for (let p = 0; p < 144 * 144; p++) {
			const q = p * 4;
			if (actual.data.subarray(q, q + 4).some((v, k) => v !== star.data[q + k]))
				delta.push({
					x: p % 144,
					y: Math.floor(p / 144),
					from: Array.from(actual.data.subarray(q, q + 4)),
					to: Array.from(star.data.subarray(q, q + 4))
				});
		}
		frame.frozenBase = {
			png: bytesToBase64(starBytes),
			sha256: await sha256(starBytes),
			rgbaSha256: await sha256(new Uint8Array(star.data))
		};
		frame.actualDisarmBase = {
			png: bytesToBase64(actualBytes),
			sha256: await sha256(actualBytes),
			rgbaSha256: await sha256(new Uint8Array(actual.data))
		};
		frame.authoredBodyRecipeFrameSha256 = frame.frozenBase.sha256;
		frame.editMask = await base64(masks[i].edit);
		recipeFrames.push({
			index,
			...frame.frozenBase,
			handEnvelope: bytesToBase64(handBytes),
			handEnvelopeSha256: await sha256(handBytes),
			actualPng: frame.actualDisarmBase.png,
			actualSha256: frame.actualDisarmBase.sha256,
			originalPng: bytesToBase64(originalBytes),
			originalSha256: await sha256(originalBytes),
			sourceArmedPng: frame.png,
			sourceArmedSha256: frame.sha256,
			sourceProtectedKeyMask: frame.bodyMask,
			sourceWeaponMask: frame.weaponMask,
			sourceUnknownMask: frame.unknownMask,
			oldGrip: { ...frame.grip },
			newGrip: { ...frame.grip },
			handRadius: 8,
			actualProviderJobId: prior.job.id,
			sourcePacketCanonicalHash: COMPLETION_DISARM_PACKET_SHA256,
			delta
		});
		put(grid, sources[i], i, 3);
		put(mask, masks[i].edit, i, 3);
		put(originalGrid, original, i, 3);
		put(designGrid, sources[i], i);
		originals.push(original);
	}
	const originalBytes = await encodePngBytes(originalGrid),
		originalHash = await sha256(originalBytes),
		armedJob = {
			id: 'synthetic-armed-receipt',
			state: 'done',
			requestHash: 'e'.repeat(64),
			params: { inpainting_image: { image: { $blob: originalHash } } },
			inputs: [originalHash],
			jobs: [{ results: [{ sha: 'f'.repeat(64) }] }]
		};
	Object.assign(prior.probe.packet, {
		sourceJobId: armedJob.id,
		sourceRequestHash: armedJob.requestHash,
		sourceGridSha256: 'f'.repeat(64),
		request: {
			...packet.request,
			seed: 735,
			inpainting_image: {
				image: { type: 'base64', base64: await base64(f.input) },
				size: { width: 288, height: 288 }
			}
		} satisfies InpaintV3
	});
	packet.sourceFirstWeaponJobId = armedJob.id;
	controls.jobs.set(armedJob.id, armedJob);
	controls.blobs.set(originalHash, new Blob([originalBytes as Uint8Array<ArrayBuffer>]));
	const designBytes = await encodePngBytes(designGrid),
		designHash = await sha256(designBytes),
		designJob = {
			id: 'synthetic-old-hatchet',
			state: 'done',
			requestHash: 'c'.repeat(64),
			jobs: [{ results: [{ sha: designHash }] }]
		};
	controls.jobs.set(designJob.id, designJob);
	controls.blobs.set(designHash, new Blob([designBytes as Uint8Array<ArrayBuffer>]));
	packet.designSource = {
		jobId: designJob.id,
		requestHash: designJob.requestHash,
		resultSha256: designHash,
		sourcePacketCanonicalHash: SWAP_PACKET_SHA256
	};
	packet.references = [];
	for (const [i, sourceCell] of [0, 3].entries()) {
		const bytes = await encodePngBytes(sources[sourceCell]);
		packet.references.push({
			index: [1, 6][i],
			sourceCell,
			gridCell: i + 4,
			png: bytesToBase64(bytes),
			sha256: await sha256(bytes),
			rgbaSha256: await sha256(new Uint8Array(sources[sourceCell].data)),
			width: 144,
			height: 144
		});
		put(grid, sources[sourceCell], i + 4, 3);
		put(mask, black(), i + 4, 3);
	}
	const gridBytes = await encodePngBytes(grid),
		maskBytes = await encodePngBytes(mask);
	packet.gridSha256 = await sha256(gridBytes);
	packet.maskSha256 = await sha256(maskBytes);
	packet.request.inpainting_image = {
		image: { type: 'base64', base64: bytesToBase64(gridBytes) },
		size: { width: 432, height: 288 }
	};
	packet.request.mask_image = {
		image: { type: 'base64', base64: bytesToBase64(maskBytes) },
		size: { width: 432, height: 288 }
	};
	const fullRows = Array.from(
		{ length: 8 },
		(_, index) =>
			recipeFrames.find((f) => f.index === index) ?? { ...structuredClone(recipeFrames[0]), index }
	);
	packet.profile = 'east-completion-body-star-v2-0-2-5-7';
	packet.bodySource = 'authored-reference-family-v2';
	packet.sourceBodyRecipeCanonicalHash = BODY_STAR_RECIPE_SHA256;
	packet.heldWindow = { x: 16, y: 16, w: 112, h: 112 };
	packet.authoredExportContract = exportContract;
	packet.bodyRecipe = {
		version: 2,
		kind: 'body-family-hand-conservation',
		cell: 144,
		indices: [0, 1, 2, 3, 4, 5, 6, 7],
		canonicalHash: BODY_STAR_RECIPE_SHA256,
		completionSourceCanonicalHash: COMPLETION_DISARM_PACKET_SHA256,
		providerBareResultHashes: [packet.sourceDisarmResultSha],
		frames: fullRows,
		authoredExportContract: exportContract
	};
	const review = () => {
		controls.approved = stableStringify({ ...packet, canonicalHash: undefined });
		controls.approvedHash = COMPLETION_SWAP_PACKET_SHA256;
	};
	const reviewRecipe = () => {
		controls.recipeApproved = stableStringify({ ...packet.bodyRecipe, canonicalHash: undefined });
		controls.recipeApprovedHash = BODY_STAR_RECIPE_SHA256;
	};
	const reviewSource = () => {
		controls.sourceApproved = stableStringify({ ...prior.probe.packet, canonicalHash: undefined });
		controls.sourceApprovedHash = COMPLETION_DISARM_PACKET_SHA256;
	};
	reviewRecipe();
	reviewSource();
	review();
	return { ...f, grid, armedJob, designJob, designHash, recipeFrames, reviewRecipe };
}

async function axisFixture() {
	const f = await completionFixture(),
		{ packet, prior } = f,
		positions = [1, 2],
		grid = makeImg(288, 288),
		mask = makeImg(288, 288),
		frames = positions.map((p, i) => ({ ...structuredClone(packet.frames[p]), index: i + 3 })),
		guides: Uint8Array[] = [];
	packet.indices = [3, 4];
	packet.cols = 2;
	packet.frames = frames;
	packet.profile = 'east-axis-repair-body-star-v2-3-4';
	packet.request.seed = 737;
	packet.canonicalHash = AXIS_REPAIR_PACKET_SHA256;
	packet.sourceArmedPacketCanonicalHash = DISARM_PACKET_SHA256;
	packet.sourceCalibrationSha256 = AXIS_CALIBRATION_SHA256;
	prior.probe.packet.canonicalHash = DISARM_PACKET_SHA256;
	prior.probe.packet.indices = [1, 3, 4, 6];
	prior.probe.packet.frames.forEach((frame, i) => (frame.index = prior.probe.packet.indices[i]));
	(prior.probe.packet as unknown as { request: InpaintV3 }).request.seed = 732;
	const masks = positions.map((p) => ({ ...f.masks[p], edit: black() })),
		sources = positions.map((p) => f.sources[p]);
	// Frozen85-point reference-head pattern, independent of the target permission being tested.
	const coordinates = [
		[111, 91],
		[112, 92],
		[113, 93],
		[114, 94],
		[114, 95],
		[114, 96],
		[113, 97],
		[113, 98],
		[113, 99],
		[112, 100],
		[112, 101],
		[112, 102],
		[111, 102],
		[110, 102],
		[109, 101],
		[108, 101],
		[107, 100],
		[106, 100],
		[105, 99],
		[106, 98],
		[107, 98],
		[108, 98],
		[109, 99],
		[110, 99],
		[111, 98],
		[111, 97],
		[111, 96],
		[112, 95],
		[111, 94],
		[110, 94],
		[109, 95],
		[109, 96],
		[108, 96],
		[107, 96],
		[106, 96],
		[105, 96],
		[104, 97],
		[103, 97],
		[103, 96],
		[104, 96],
		[108, 95],
		[109, 94],
		[110, 93],
		[111, 95],
		[110, 95],
		[110, 96],
		[110, 97],
		[110, 98],
		[109, 98],
		[109, 97],
		[108, 97],
		[107, 97],
		[106, 97],
		[105, 97],
		[105, 98],
		[104, 98],
		[108, 99],
		[107, 99],
		[106, 99],
		[110, 100],
		[109, 100],
		[108, 100],
		[110, 101],
		[111, 101],
		[111, 100],
		[111, 99],
		[112, 99],
		[112, 98],
		[112, 97],
		[112, 96],
		[113, 96],
		[113, 95],
		[115, 93],
		[115, 92],
		[113, 94],
		[112, 94],
		[114, 93],
		[114, 92],
		[112, 93],
		[111, 93],
		[113, 92],
		[113, 91],
		[111, 92],
		[110, 92],
		[112, 91]
	].map(([x, y]) => ({ x, y }));
	const headMask = black(),
		referenceImage = structuredClone(f.sources[2]);
	for (const { x, y } of coordinates) {
		set(headMask, x, y);
		referenceImage.data.set([132, 132, 132, 255], (y * 144 + x) * 4);
	}
	const headMaskBytes = await encodePngBytes(headMask);
	packet.authoringControl = {
		headGuide: {
			kind: 'reference-projected-rectangle',
			referenceIndex: 5,
			referenceDesignSourceIndex: 0,
			referenceSourceCell: 2,
			referenceResultSha256: 'pending-synthetic-reference',
			referenceGrip: { x: 93, y: 82 },
			referenceAxisRadians: 0.47525070861863555,
			sourceAlong: { min: 15.297639756007088, max: 27.392349808939958, length: 12.09471005293287 },
			sourceAcross: {
				min: -1.6321315316709268,
				max: 10.946084644736459,
				length: 12.578216176407386
			},
			alongTranslation: -5.466679472960603,
			coreAlong: { min: 9.830960283046485, max: 21.925670335979355 },
			coreAcross: { min: -1.6321315316709268, max: 10.946084644736459 },
			rasterMargin: 1,
			sourceHeadMaskPng: bytesToBase64(headMaskBytes),
			sourceHeadMaskSha256: await sha256(headMaskBytes),
			sourceHeadCoordinates: coordinates,
			sourceHeadPixelCount: 85
		}
	};
	for (const [i, frame] of frames.entries()) {
		const angle = [40.126509991802564, 29.164058074145856][i],
			a = (angle * Math.PI) / 180,
			ux = Math.cos(a),
			uy = Math.sin(a),
			headCenterReach = 15.87831530951292,
			headCenterAcross = 4.656976556532766,
			guide = black(),
			bits = new Uint8Array(144 * 144);
		frame.geometry = {
			sourceBladeAxisDegrees: angle,
			sourceBladeAxisRadians: a,
			distalReach: 21.925670335979355,
			headCenterReach,
			headCenterAcross,
			headAlongMin: 9.830960283046485,
			headAlongMax: 21.925670335979355,
			headAcrossMin: -1.6321315316709268,
			headAcrossMax: 10.946084644736459,
			headRasterMargin: 1,
			shaftHalfWidth: 2.5,
			pommelReach: -8,
			headCenter: {
				x: frame.grip.x + ux * headCenterReach - uy * headCenterAcross,
				y: frame.grip.y + uy * headCenterReach + ux * headCenterAcross
			},
			maximumGripRadius: 40,
			heldWindow: { x: 16, y: 16, w: 112, h: 112 },
			grip: { ...frame.grip }
		};
		for (let p = 0; p < bits.length; p++) {
			const x = p % 144,
				y = Math.floor(p / 144),
				dx = x + 0.5 - frame.grip.x,
				dy = y + 0.5 - frame.grip.y,
				t = dx * ux + dy * uy,
				v = -dx * uy + dy * ux,
				inGuide =
					x >= 16 &&
					x < 128 &&
					y >= 16 &&
					y < 128 &&
					((t >= -8 && t <= 21.925670335979355 && Math.abs(v) <= 2.5) ||
						(t >= 8.830960283046485 &&
							t <= 22.925670335979355 &&
							v >= -2.6321315316709268 &&
							v <= 11.946084644736459));
			if (inGuide) {
				set(guide, x, y);
				bits[p] = 1;
			}
			if (masks[i].weapon.data[p * 4] || (!sources[i].data[p * 4 + 3] && inGuide))
				set(masks[i].edit, x, y);
		}
		const guideBytes = await encodePngBytes(guide);
		frame.guidePermissionMask = bytesToBase64(guideBytes);
		frame.guidePermissionMaskSha256 = await sha256(guideBytes);
		frame.editMask = await base64(masks[i].edit);
		guides.push(bits);
		put(grid, sources[i], i);
		put(mask, masks[i].edit, i);
		const r = structuredClone(f.recipeFrames[positions[i]]);
		r.index = frame.index;
		r.sourcePacketCanonicalHash = DISARM_PACKET_SHA256;
		packet.bodyRecipe!.frames[frame.index] = r;
	}
	const completionGrid = structuredClone(f.grid);
	put(completionGrid, referenceImage, 2, 3);
	const completionResultBytes = await encodePngBytes(completionGrid),
		completionHash = await sha256(completionResultBytes),
		newDesign = {
			id: 'synthetic-736-design',
			state: 'done',
			requestHash: 'd'.repeat(64),
			jobs: [{ results: [{ sha: completionHash }] }]
		};
	controls.jobs.set(newDesign.id, newDesign);
	controls.blobs.set(completionHash, new Blob([completionResultBytes as Uint8Array<ArrayBuffer>]));
	packet.authoringControl.headGuide.referenceResultSha256 = completionHash;
	packet.designSources = [
		{
			jobId: newDesign.id,
			requestHash: newDesign.requestHash,
			resultSha256: completionHash,
			sourcePacketCanonicalHash: COMPLETION_SWAP_PACKET_SHA256
		},
		packet.designSource!
	];
	packet.designSource = undefined;
	packet.references = [];
	for (const [i, sourceCell] of [2, 3].entries()) {
		const image = i === 0 ? referenceImage : f.sources[sourceCell],
			bytes = await encodePngBytes(image);
		packet.references.push({
			index: [5, 6][i],
			sourceCell,
			gridCell: i + 2,
			designSourceIndex: i,
			png: bytesToBase64(bytes),
			sha256: await sha256(bytes),
			rgbaSha256: await sha256(new Uint8Array(image.data)),
			width: 144,
			height: 144
		});
		put(grid, image, i + 2);
		put(mask, black(), i + 2);
	}
	const gridBytes = await encodePngBytes(grid),
		maskBytes = await encodePngBytes(mask);
	packet.gridSha256 = await sha256(gridBytes);
	packet.maskSha256 = await sha256(maskBytes);
	packet.request.inpainting_image = {
		image: { type: 'base64', base64: bytesToBase64(gridBytes) },
		size: { width: 288, height: 288 }
	};
	packet.request.mask_image = {
		image: { type: 'base64', base64: bytesToBase64(maskBytes) },
		size: { width: 288, height: 288 }
	};
	const review = () => {
		controls.approved = stableStringify({ ...packet, canonicalHash: undefined });
		controls.approvedHash = AXIS_REPAIR_PACKET_SHA256;
	};
	const reviewSource = () => {
		controls.sourceApproved = stableStringify({ ...prior.probe.packet, canonicalHash: undefined });
		controls.sourceApprovedHash = DISARM_PACKET_SHA256;
	};
	f.reviewRecipe();
	reviewSource();
	review();
	return { packet, prior, newDesign };
}

test('the exact reviewed disarm source dispatches one bounded swap, including foreground W over frame6 bare anatomy', async () => {
	const { packet, bodies, masks } = await fixture(),
		p = 60 * 144 + 80,
		before = structuredClone(packet);
	expect(bodies[3].data[p * 4 + 3]).toBe(255);
	expect(masks[3].weapon.data[p * 4]).toBe(255);
	expect(masks[3].edit.data[p * 4]).toBe(255);
	await submitSwap(packet);
	expect(controls.dispatch).toHaveBeenCalledExactlyOnceWith(
		{ key: SWAP_KEY, label: 'Frozen weapon-aware body, one-handed hatchet swap', units: 25 },
		packet,
		packet.request
	);
	expect(packet).toEqual(before);
});

test.each(['canonical', 'prompt'] as const)(
	'tampered %s rejects before reading or refreshing the old disarm receipt',
	async (mode) => {
		const { packet } = await fixture();
		if (mode === 'canonical') packet.canonicalHash = 'a'.repeat(64);
		if (mode === 'prompt') packet.request.description += ' Unreviewed.';
		await expect(submitSwap(packet)).rejects.toThrow(
			'differs from the reviewed source-bound diagnostic'
		);
		expect(controls.exportDisarm).not.toHaveBeenCalled();
		noDispatch();
	}
);

test.each([
	'missing',
	'pending',
	'failed',
	'job-id',
	'call-id',
	'source-pin',
	'result-id'
] as const)('a %s source receipt cannot authorize this limited swap', async (mode) => {
	const { packet, prior } = await fixture();
	if (mode === 'missing') controls.prior = { probe: null, job: undefined, images: [] };
	if (mode === 'pending') prior.job.state = 'running';
	if (mode === 'failed') prior.job.state = 'failed';
	if (mode === 'job-id') prior.job.id = 'different-job';
	if (mode === 'call-id') prior.probe.callId = 'different-call';
	if (mode === 'source-pin') prior.probe.packet.canonicalHash = 'a'.repeat(64);
	if (mode === 'result-id') prior.images[0].sha = 'b'.repeat(64);
	await expect(submitSwap(packet)).rejects.toThrow('exact reviewed completed disarm receipt');
	noDispatch();
});

test('a changed disarm PNG cannot be replaced with another body under the old receipt hash', async () => {
	const { packet, prior } = await fixture();
	prior.images[0].png = await base64(makeImg(288, 288));
	await expect(submitSwap(packet)).rejects.toThrow(
		'frozen disarm result or original armed input hash changed'
	);
	noDispatch();
});

test('the armed input must be attributable to an actual image input on the old paid disarm job', async () => {
	const { packet, prior } = await fixture();
	prior.job.inputs = [];
	await expect(submitSwap(packet)).rejects.toThrow('original armed input hash changed');
	noDispatch();
});

test('the old unsigned packet is reverified rather than trusting its stored canonicalHash field', async () => {
	const { packet, prior } = await fixture();
	prior.probe.packet.frames[0].grip.x++;
	await expect(submitSwap(packet)).rejects.toThrow(
		'reviewed armed source packet or original input identity changed'
	);
	noDispatch();
});

test('invalid frame selection and bounded canvas contract fail before source access', async () => {
	const { packet } = await fixture();
	packet.indices = [0, 1, 2, 3];
	expect(() => parseSwapPacket(packet)).toThrow('fixed four-frame');
	packet.indices = [1, 3, 4, 6];
	packet.request.mask_image.size.width = 432;
	await expect(submitSwap(packet)).rejects.toThrow('bounded 288 by 288');
	expect(controls.exportDisarm).not.toHaveBeenCalled();
	noDispatch();
});

test('736 binds a separately authored B-star recipe and two raw hatchet references without replacing the actual735 ancestor', async () => {
	const { packet, prior, recipeFrames } = await completionFixture(),
		before = structuredClone(packet),
		actualBefore = structuredClone(prior.images);
	expect(recipeFrames[0].delta.length).toBeGreaterThan(0);
	expect(packet.frames[0].frozenBase.rgbaSha256).not.toBe(
		packet.frames[0].actualDisarmBase!.rgbaSha256
	);
	await submitSwap(packet);
	expect(controls.dispatch).toHaveBeenCalledExactlyOnceWith(
		{
			key: COMPLETION_SWAP_KEY,
			label: 'Authored completion body, one-handed hatchet swap',
			units: 25
		},
		packet,
		packet.request
	);
	expect(controls.exportCompletionDisarm).toHaveBeenCalledOnce();
	expect(controls.exportDisarm).not.toHaveBeenCalled();
	expect(packet).toEqual(before);
	expect(prior.images).toEqual(actualBefore);
});

test.each(['seed', 'indices', 'pin'] as const)(
	'736 rejects a mismatched %s before reading ancestor receipts',
	async (mode) => {
		const { packet } = await completionFixture();
		if (mode === 'seed') packet.request.seed = 733;
		if (mode === 'indices') packet.indices = [1, 3, 4, 6];
		if (mode === 'pin') packet.canonicalHash = SWAP_PACKET_SHA256;
		await expect(submitSwap(packet)).rejects.toThrow(
			mode === 'seed' || mode === 'indices'
				? 'fixed four-frame'
				: 'differs from the reviewed source-bound'
		);
		expect(controls.exportCompletionDisarm).not.toHaveBeenCalled();
		expect(controls.exportDisarm).not.toHaveBeenCalled();
		noDispatch();
	}
);

test('736 cannot use the original732 disarm profile as its completed ancestor', async () => {
	const { packet, prior } = await completionFixture();
	prior.probe.packet.canonicalHash = DISARM_PACKET_SHA256;
	await expect(submitSwap(packet)).rejects.toThrow('exact reviewed completed disarm receipt');
	noDispatch();
});

test('the completion one-shot receipt and export preserve original733 bytes', async () => {
	const { packet } = await completionFixture(),
		old = JSON.stringify({
			version: 1,
			packet: { request: { seed: 733 } },
			callId: 'old-swap',
			jobId: 'old-swap-receipt'
		});
	controls.receipts.set(SWAP_KEY, old);
	controls.dispatch.mockImplementation(async (profile: { key: string }, p: SwapPacket) => {
		const row = {
			version: 1,
			packet: p,
			callId: 'new-completion-swap',
			jobId: 'new-completion-swap-receipt'
		};
		controls.receipts.set(profile.key, JSON.stringify(row));
		return row;
	});
	await submitSwap(packet);
	expect(readCompletionSwap()?.jobId).toBe('new-completion-swap-receipt');
	expect(readSwap()?.jobId).toBe('old-swap-receipt');
	expect(controls.receipts.get(SWAP_KEY)).toBe(old);
	await exportCompletionSwap();
	expect(controls.export).toHaveBeenCalledExactlyOnceWith(COMPLETION_SWAP_KEY);
	expect(controls.receipts.get(SWAP_KEY)).toBe(old);
});

test.each(['pending', 'request', 'result', 'original-input'] as const)(
	'736 rejects changed %s ancestry on the actual734 source job',
	async (mode) => {
		const { packet, armedJob } = await completionFixture();
		if (mode === 'pending') armedJob.state = 'running';
		if (mode === 'request') armedJob.requestHash = 'a'.repeat(64);
		if (mode === 'result') armedJob.jobs[0].results[0].sha = 'a'.repeat(64);
		if (mode === 'original-input') armedJob.inputs = [];
		await expect(submitSwap(packet)).rejects.toThrow(
			mode === 'original-input' ? 'original input identity' : 'original armed source ancestry'
		);
		noDispatch();
	}
);

test.each(['pending', 'request', 'png'] as const)(
	'736 rejects an invalid %s hatchet design reference',
	async (mode) => {
		const { packet, designJob, designHash } = await completionFixture();
		if (mode === 'pending') designJob.state = 'running';
		if (mode === 'request') designJob.requestHash = 'a'.repeat(64);
		if (mode === 'png')
			controls.blobs.set(
				designHash,
				new Blob([(await encodePngBytes(makeImg(288, 288))) as Uint8Array<ArrayBuffer>])
			);
		await expect(submitSwap(packet)).rejects.toThrow(
			mode === 'png' ? 'hatchet design PNG changed' : 'completed hatchet design receipt'
		);
		noDispatch();
	}
);
test('737 binds only targets3/4 to original732 source cells1/2 and the unchanged authored family', async () => {
	const { packet, prior } = await axisFixture(),
		before = structuredClone(packet);
	expect(prior.probe.packet.indices).toEqual([1, 3, 4, 6]);
	await submitSwap(packet);
	expect(controls.dispatch).toHaveBeenCalledExactlyOnceWith(
		{ key: AXIS_REPAIR_KEY, label: 'Calibrated two-frame hatchet axis repair', units: 25 },
		packet,
		packet.request
	);
	expect(controls.exportDisarm).toHaveBeenCalledOnce();
	expect(controls.exportCompletionDisarm).not.toHaveBeenCalled();
	expect(packet).toEqual(before);
});

test.each(['seed', 'indices', 'pin', 'wrong-source'] as const)(
	'737 rejects %s cross-profile confusion before any dispatch',
	async (mode) => {
		const { packet, prior } = await axisFixture();
		if (mode === 'seed') packet.request.seed = 736;
		if (mode === 'indices') packet.indices = [5, 6];
		if (mode === 'pin') packet.canonicalHash = COMPLETION_SWAP_PACKET_SHA256;
		if (mode === 'wrong-source') prior.probe.packet.canonicalHash = COMPLETION_DISARM_PACKET_SHA256;
		await expect(submitSwap(packet)).rejects.toThrow(
			mode === 'seed'
				? 'four-frame'
				: mode === 'indices'
					? 'two-frame'
					: mode === 'pin'
						? 'differs from the reviewed source-bound'
						: 'exact reviewed completed disarm'
		);
		noDispatch();
	}
);

test('737 rejects a pending second design receipt', async () => {
	const { packet, newDesign } = await axisFixture();
	newDesign.state = 'running';
	await expect(submitSwap(packet)).rejects.toThrow('completed hatchet design receipt');
	noDispatch();
});
test('the737 receipt and free export never overwrite the prior failed or unqualified swap profiles', async () => {
	const { packet } = await axisFixture(),
		old = 'original733 receipt bytes',
		completion = 'completion736 receipt bytes';
	controls.receipts.set(SWAP_KEY, old);
	controls.receipts.set(COMPLETION_SWAP_KEY, completion);
	controls.dispatch.mockImplementation(async (profile: { key: string }, p: SwapPacket) => {
		const row = { version: 1, packet: p, callId: 'axis-call', jobId: 'axis-job' };
		controls.receipts.set(profile.key, JSON.stringify(row));
		return row;
	});
	await submitSwap(packet);
	expect(readAxisRepair()?.jobId).toBe('axis-job');
	await exportAxisRepair();
	expect(controls.export).toHaveBeenCalledExactlyOnceWith(AXIS_REPAIR_KEY);
	expect(controls.receipts.get(SWAP_KEY)).toBe(old);
	expect(controls.receipts.get(COMPLETION_SWAP_KEY)).toBe(completion);
});
