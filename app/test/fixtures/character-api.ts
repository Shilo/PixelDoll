// Offline transport used by Playwright and the dev-only Codex-browser fixture. No credentials or network calls.
import { base64ToBytes, bytesToBase64, makeImg, type Img } from '../../src/lib/image/png.ts';
import { decodePngBytes, encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { DIRECTIONS, type DirectionName, type Keypoint } from '../../src/lib/rig/rig.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { opaqueBox } from '../../src/lib/rig/normalize.ts';
import { zip } from '../../src/lib/store/zip.ts';
type Image = { base64: string };
interface Input {
	description?: string;
	seed?: number;
	mode?: string;
	character_id?: string;
	image_size?: { width: number };
	reference_image?: Image;
	direction_images?: Partial<Record<DirectionName, Image>>;
	n_directions?: number;
	first_frame?: Image;
	frame_count?: number;
	keypoints?: Keypoint[][];
	directions?: DirectionName[] | Partial<Record<DirectionName, Image>>;
	image?: Image;
}
export class CharacterApi {
	calls: { method: string; path: string; body: Input | null }[] = [];
	private jobs = new Map<string, object>();
	private images = new Map<string, Uint8Array>();
	private standing = new Map<string, Map<DirectionName, { image: Img; points: Keypoint[] }>>();
	private markers = new Map<number, { size: number; points: Keypoint[] }>();
	private serial = 0;
	private json(body: unknown, status = 200) {
		return Response.json(body, { status });
	}
	private points(im: Img): Keypoint[] {
		const b = opaqueBox(im)!,
			cx = (b.x0 + b.x1) / 2,
			h = b.y1 - b.y0;
		return LABELS.map((label) => ({
			label,
			x:
				(cx + (label.startsWith('RIGHT') ? -h / 10 : label.startsWith('LEFT') ? h / 10 : 0)) / im.w,
			y:
				(b.y0 +
					h *
						(/NOSE|EYE|EAR/.test(label)
							? 0.12
							: /NECK|SHOULDER/.test(label)
								? 0.27
								: /ELBOW/.test(label)
									? 0.4
									: /ARM/.test(label)
										? 0.55
										: /HIP/.test(label)
											? 0.58
											: /KNEE/.test(label)
												? 0.78
												: 0.96)) /
				im.h
		}));
	}
	private async output(im: Img, points?: Keypoint[]): Promise<string> {
		if (points) {
			const b = opaqueBox(im)!,
				id = ++this.serial,
				x = Math.floor((b.x0 + b.x1) / 2),
				y = Math.floor((b.y0 + b.y1) / 2);
			im = { ...im, data: new Uint8ClampedArray(im.data) };
			im.data.set([17, id >> 8, id & 255, 255], (y * im.w + x) * 4);
			this.markers.set(id, { size: im.w, points });
		}
		return bytesToBase64(await encodePngBytes(im));
	}
	private async job(last: object) {
		const id = `fixture-job-${++this.serial}`;
		this.jobs.set(id, {
			id,
			status: 'completed',
			created_at: '',
			usage: { type: 'generations', generations: 3 },
			last_response: last
		});
		return this.json({ background_job_id: id });
	}
	async handle(method: string, url: string, body: Input | null = null): Promise<Response> {
		const path = new URL(url).pathname;
		this.calls.push({ method, path, body });
		if (this.images.has(path))
			return new Response(this.images.get(path)! as Uint8Array<ArrayBuffer>, {
				headers: { 'content-type': 'image/png' }
			});
		if (path === '/v2/balance')
			return this.json({
				credits: { type: 'usd', usd: 0 },
				subscription: {
					type: 'generations',
					status: 'active',
					plan: 'Tier 3: fixture',
					generations: 10000,
					total: 10000
				}
			});
		if (path.startsWith('/v2/background-jobs/'))
			return this.json(
				this.jobs.get(path.split('/').pop()!) ?? {},
				this.jobs.has(path.split('/').pop()!) ? 200 : 404
			);
		if (path === '/v2/enhance-character-v3-prompt') {
			if (body?.description?.includes('[slow]')) await new Promise((r) => setTimeout(r, 2000));
			if (body?.description?.includes('[fail]'))
				return this.json({ detail: 'Offline enhancement failure' }, 503);
			if (body?.description?.includes('[invalid]')) return this.json({ enhanced_prompt: '' });
			return this.json({
				enhanced_prompt: `${body?.description}\nSubtle freckles and expressive eyes.`,
				usage: { type: 'generations', generations: 0.05 }
			});
		}
		if (path === '/v2/create-character-v3' && body?.reference_image) {
			const id = crypto.randomUUID();
			const standing = new Map<DirectionName, { image: Img; points: Keypoint[] }>();
			for (const dir of DIRECTIONS) {
				const ref = dir === 'south' ? body.reference_image : body.direction_images?.[dir];
				if (!ref && body.n_directions === 4 && dir.includes('-')) continue;
				if (!ref) return this.json({ detail: `Missing original ${dir}` }, 422);
				const image = await decodePngBytes(base64ToBytes(ref.base64));
				standing.set(dir, { image, points: this.points(image) });
			}
			this.standing.set(id, standing);
			return this.json({
				character_id: id,
				usage: { type: 'generations', generations: 0.25 }
			});
		}
		if (path === '/v2/create-character-v3' || path === '/v2/create-character-with-8-directions') {
			const size = body?.image_size?.width ?? 64,
				urls: Record<string, string> = {};
			const south = Array.isArray(body?.directions) ? undefined : body?.directions?.south;
			for (const [index, dir] of DIRECTIONS.entries()) {
				const im = makeImg(size, size);
				for (let y = Math.floor(size * 0.14); y < Math.floor(size * 0.87); y++)
					for (let x = Math.floor(size * 0.35); x < Math.floor(size * 0.58); x++)
						im.data.set([140 + index * 9, 100, 80, 255], (y * size + x) * 4);
				const path = `/creator-fixture/${++this.serial}/${dir}.png`;
				this.images.set(
					path,
					dir === 'south' && south ? base64ToBytes(south.base64) : await encodePngBytes(im)
				);
				urls[dir] = `https://cdn.pixellab.ai${path}`;
			}
			return this.job({ storage_urls: urls });
		}
		if (path.startsWith('/v2/characters/') && method === 'GET') {
			const [, , , id, suffix] = path.split('/');
			const standing = this.standing.get(id);
			if (!standing) return this.json({ detail: 'Offline fixture character not found' }, 404);
			if (suffix === 'zip')
				return new Response(
					(await zip([
						{ name: 'metadata.json', data: new TextEncoder().encode('{}') },
						...(await Promise.all(
							[...standing].map(async ([direction, { image }]) => ({
								name: `rotations/${direction}.png`,
								data: await encodePngBytes(image)
							}))
						))
					])) as Uint8Array<ArrayBuffer>,
					{ headers: { 'content-type': 'application/zip' } }
				);
			return this.json({
				id,
				status: 'completed',
				template_id: 'mannequin',
				rotation_urls: Object.fromEntries(
					[...standing.keys()].map((dir) => [dir, `https://cdn.pixellab.ai/${dir}.png`])
				),
				skeletons: {
					'2d_references': Object.fromEntries(
						[...standing].map(([dir, { points }]) => [
							dir,
							{ keypoints: Object.fromEntries(points.map((p) => [p.label, { x: p.x, y: p.y }])) }
						])
					)
				}
			});
		}
		if (path === '/v2/characters/animations') {
			const directions = body?.directions;
			if (!Array.isArray(directions) || !directions.length)
				return this.json({ detail: 'Missing animation directions' }, 422);
			const dir = directions[0],
				source = this.standing.get(body!.character_id!)!.get(dir)!,
				images = [];
			for (let i = 0; i < 8; i++)
				images.push({ type: 'base64', base64: await this.output(source.image, source.points) });
			return this.job({ direction: dir, images });
		}
		if (path === '/v2/animate-pixminimax') {
			const first = body?.first_frame?.base64;
			const count = body?.frame_count;
			if (!first || !count)
				return this.json({ detail: 'Missing motion source or frame count' }, 422);
			const image = await decodePngBytes(base64ToBytes(first));
			const points = this.points(image);
			const images = [];
			for (let index = 0; index < count; index++)
				images.push({ type: 'base64', base64: await this.output(image, points) });
			return this.job({ images });
		}
		if (path === '/v2/animate-with-skeleton-v3') {
			const im = await decodePngBytes(base64ToBytes(body!.first_frame!.base64)),
				images = [];
			for (const points of body!.keypoints!)
				images.push({ type: 'base64', base64: await this.output(im, points) });
			return this.job({ images });
		}
		if (path === '/v2/estimate-skeleton') {
			const im = await decodePngBytes(base64ToBytes(body!.image!.base64));
			let points = this.points(im);
			for (let p = 0; p < im.data.length; p += 4)
				if (im.data[p] === 17 && im.data[p + 3] === 255) {
					const record = this.markers.get(im.data[p + 1] * 256 + im.data[p + 2]);
					if (record) {
						const offset = Math.floor((im.w - record.size) / 2);
						points = record.points.map((k) => ({
							...k,
							x: (k.x * record.size + offset) / im.w,
							y: (k.y * record.size + offset) / im.h
						}));
						break;
					}
				}
			return this.json({ keypoints: points, usage: { type: 'generations', generations: 0.1 } });
		}
		return this.json({ detail: `Unexpected offline fixture request: ${method} ${path}` }, 422);
	}
}
