// Art from PixelLab for Your art: the Creator gallery's list text and an object's pictures as art files.
import { describe, expect, test } from 'vitest';
import { parseGalleryList } from '../../src/lib/pixellab/gallery.ts';
import { objectArt } from '../../src/lib/pixellab/library.ts';
import { LocalizedError } from '../../src/lib/message.ts';

describe('gallery list', () => {
	test('reads each image line and the total, skipping the rest', () => {
		const page = parseGalleryList(
			[
				'gallery images: 7,584 total',
				'showing 1-3 of 7584',
				'  gallery:298b0eeb-ab76-5ec0-8db7-403052a247e8 | This pixel art character is a solid brig... | 152x152, 3 frames | 2026-12-10',
				'  gallery:413b3fcd-8906-5481-ba6e-4d5914745c85 | make it a red flower | 24x28 | 2026-12-10',
				'  gallery:5a | a sign | reading OPEN | 16x8 | 2026-12-09',
				'  gallery:6b | no size here',
				'  something new the parser does not know',
				'',
				'next: list_images(offset=3)',
				'',
				'download: ...'
			].join('\n')
		);
		expect(page.total).toBe(7584);
		expect(page.images).toEqual([
			{
				id: 'gallery:298b0eeb-ab76-5ec0-8db7-403052a247e8',
				description: 'This pixel art character is a solid brig...',
				width: 152,
				height: 152
			},
			{
				id: 'gallery:413b3fcd-8906-5481-ba6e-4d5914745c85',
				description: 'make it a red flower',
				width: 24,
				height: 28
			},
			{ id: 'gallery:5a', description: 'a sign | reading OPEN', width: 16, height: 8 },
			{ id: 'gallery:6b', description: 'no size here' }
		]);
	});

	test('an empty gallery is an empty page', () => {
		expect(parseGalleryList('gallery images: 0 total')).toEqual({ images: [], total: 0 });
	});

	test('past the end is an empty page, not an error', () => {
		expect(parseGalleryList('gallery images: 3 total', 20).images).toEqual([]);
	});

	test('text it cannot read fails clearly, when the total says there are images or there is no total', () => {
		for (const [text, offset] of [
			['gallery images: 12 total\n  image 1, a cat', 0],
			['Something went sideways.', 0]
		] as const) {
			const error = (() => {
				try {
					parseGalleryList(text, offset);
				} catch (e) {
					return e;
				}
			})();
			expect(error).toBeInstanceOf(LocalizedError);
			expect((error as LocalizedError).translation.key).toBe('pixelLabArt.error.galleryFormat');
		}
	});
});

describe('object art', () => {
	const rotations = {
		south: 'https://cdn.pixellab.ai/o/south.png',
		east: 'https://cdn.pixellab.ai/o/east.png',
		north: 'https://cdn.pixellab.ai/o/north.png',
		west: 'https://cdn.pixellab.ai/o/west.png',
		'south-east': null
	};

	test('one picture per facing the character draws, named after it; mirrored facings are left out', () => {
		expect(objectArt({ rotation_urls: rotations }, ['south', 'east', 'south-east'])).toEqual([
			{ name: 'south.png', url: rotations.south },
			{ name: 'east.png', url: rotations.east }
		]);
	});

	test('a single-direction object is one unnamed picture, which lands on the facing shown', () => {
		expect(
			objectArt(
				{
					rotation_urls: { south: null, east: null },
					storage_urls: { unknown: 'https://cdn.pixellab.ai/o/unknown.png' }
				},
				['south', 'east']
			)
		).toEqual([{ name: 'object.png', url: 'https://cdn.pixellab.ai/o/unknown.png' }]);
	});

	test('without any facing the character draws, its south view is one unnamed picture', () => {
		expect(objectArt({ rotation_urls: rotations }, ['north-east'])).toEqual([
			{ name: 'object.png', url: rotations.south }
		]);
	});

	test('an object without pictures says so', () => {
		expect(() => objectArt({ rotation_urls: null, storage_urls: {} }, ['south'])).toThrow(
			LocalizedError
		);
	});
});

describe('art files', () => {
	test('a picture whose size cannot be read first is refused before it is decoded', async () => {
		const decoded: unknown[] = [];
		globalThis.URL.createObjectURL ??= () => 'blob:art';
		globalThis.URL.revokeObjectURL ??= () => {};
		const stubs = {
			Image: class {
				onerror?: () => void;
				set src(_: string) {
					queueMicrotask(() => this.onerror?.());
				}
			},
			createImageBitmap: async (file: unknown) => {
				decoded.push(file);
				return { width: 100_000, height: 100_000, close() {} };
			}
		};
		const { readArtFile } = await import('../../src/studio/artFile.ts');
		const saved = Object.fromEntries(
			Object.keys(stubs).map((name) => [name, (globalThis as Record<string, unknown>)[name]])
		);
		Object.assign(globalThis, stubs);
		try {
			await expect(
				readArtFile(new File(['GIF89a'], 'huge.gif', { type: 'image/gif' }))
			).rejects.toMatchObject({ translation: { key: 'reference.unreadable' } });
			expect(decoded).toEqual([]);
		} finally {
			Object.assign(globalThis, saved);
		}
	});
});

describe('mislabeled art files', () => {
	test('a picture typed PNG that is not one is still measured before it is decoded', async () => {
		const decoded: unknown[] = [];
		globalThis.URL.createObjectURL ??= () => 'blob:art';
		globalThis.URL.revokeObjectURL ??= () => {};
		const stubs = {
			Image: class {
				naturalWidth = 1025;
				naturalHeight = 8;
				onload?: () => void;
				set src(_: string) {
					queueMicrotask(() => this.onload?.());
				}
			},
			createImageBitmap: async (file: unknown) => {
				decoded.push(file);
				return { width: 1025, height: 8, close() {} };
			}
		};
		const { readArtFile } = await import('../../src/studio/artFile.ts');
		const saved = Object.fromEntries(
			Object.keys(stubs).map((name) => [name, (globalThis as Record<string, unknown>)[name]])
		);
		Object.assign(globalThis, stubs);
		try {
			const jpeg = new Uint8Array(32).fill(0xff);
			await expect(
				readArtFile(new File([jpeg], 'wide.png', { type: 'image/png' }))
			).rejects.toMatchObject({ translation: { key: 'drawing.error.tooManyPixels' } });
			expect(decoded).toEqual([]);
		} finally {
			Object.assign(globalThis, saved);
		}
	});
});

describe('gallery images', () => {
	test('the image picked is read before thumbnails still waiting', async () => {
		const { forgetGalleryFrames, galleryFrame } = await import('../../src/lib/pixellab/gallery.ts');
		forgetGalleryFrames();
		const asked: string[] = [];
		const answers: (() => void)[] = [];
		const reply = JSON.stringify({
			result: { content: [{ type: 'image', data: btoa('png'), mimeType: 'image/png' }] }
		});
		const fetching = globalThis.fetch;
		globalThis.fetch = (async (_url: string, init: RequestInit) => {
			asked.push(JSON.parse(String(init.body)).params.arguments.job_id);
			await new Promise<void>((answer) => answers.push(answer));
			return new Response(reply, { status: 200 });
		}) as typeof fetch;
		const settle = () => new Promise((done) => setTimeout(done, 0));
		try {
			const thumbnails = ['a', 'b', 'c', 'd'].map((id) => galleryFrame('key', id));
			galleryFrame('key', 'd', undefined, {}, true);
			await settle();
			expect(asked).toEqual(['a', 'b']);
			answers.shift()!();
			await settle();
			expect(asked).toEqual(['a', 'b', 'd']);
			for (const answer of answers.splice(0)) answer();
			await settle();
			answers.splice(0).forEach((answer) => answer());
			await Promise.all(thumbnails);
		} finally {
			globalThis.fetch = fetching;
		}
	});
});
