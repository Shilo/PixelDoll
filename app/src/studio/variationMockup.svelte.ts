import copy from '../locales/prototypes/variation-mockup.en.json';
import { decodePng, makeImg, type Img } from '../lib/image/png.ts';
import { over, type Frame } from '../lib/compose/compose.ts';
import type { DirectionName } from '../lib/store/manifest.ts';

export function mockText(key: keyof typeof copy, values: Record<string, string | number> = {}) {
	return copy[key].replace(/\{(\w+)\}/g, (token, name: string) => String(values[name] ?? token));
}

export type Layout = 'off' | 'inline' | 'wardrobe' | 'shop' | 'sheet' | 'screen';
export const layouts = ['off', 'inline', 'wardrobe', 'shop', 'sheet', 'screen'] as const;
export const folderStyles = ['draftFolder', 'case', 'chest', 'swatches'] as const;
export type FolderStyle = (typeof folderStyles)[number];
export const scenarios = ['full', 'eastWalk', 'eastStill', 'partial'] as const;
export const variations = ['slate', 'saddle', 'moss', 'reinforced', 'plum', 'dust'] as const;

export const variationMockupEnabled =
	import.meta.env.DEV && new URLSearchParams(location.search).has('variation-mockups');

export const mockup = $state({
	layout: 'off' as Layout,
	scenario: 'full' as (typeof scenarios)[number],
	step: 'try' as 'prompt' | 'try' | 'review' | 'ready' | 'used',
	selected: 2,
	baseline: false
});
let sprites = $state.raw<Img[][]>([]);
let load: Promise<void> | undefined;
export function loadMockupArtwork() {
	return (load ??= import('../ui/variation-pants.png?url').then(async ({ default: url }) => {
		const response = await fetch(url);
		if (!response.ok) throw new Error('Could not load the mockup artwork.');
		const strip = await decodePng(await response.blob());
		sprites = Array.from({ length: 2 }, (_, row) =>
			variations.map((_, col) => {
				const sprite = makeImg(64, 64);
				for (let y = 0; y < 64; y++) {
					const offset = ((row * 64 + y) * strip.w + col * 64) * 4;
					sprite.data.set(strip.data.subarray(offset, offset + 256), y * 256);
				}
				return sprite;
			})
		);
	}));
}

export function mockupDirection(): DirectionName {
	return mockup.scenario === 'eastWalk' || mockup.scenario === 'eastStill' ? 'east' : 'south';
}

export function mockupLayer(index: number) {
	return sprites[mockupDirection() === 'east' ? 1 : 0]?.[index] ?? null;
}

export function addMockupLayer(image: Img, frame: Frame, layer: Img) {
	const copy = { ...image, data: image.data.slice() };
	over(copy, layer, frame.x - 32, frame.y - 64);
	return copy;
}
