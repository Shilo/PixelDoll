// Rebuild the approved B03 Tall artwork with ImageMagick 7 and librsvg (see docs/brand.md).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const web = new URL('../public/', import.meta.url);
const desktop = new URL('../../desktop/src-tauri/icons/', import.meta.url);
const read = (path) => readFileSync(new URL(path, web), 'utf8');
const write = (path, data, base = web) => writeFileSync(new URL(path, base), data);
const master = read('brand/icon.svg');
const small = read('favicon.svg');

for (const layout of ['inline', 'stacked']) {
	const dark = read('brand/' + layout + '.svg');
	write(
		'brand/' + layout + '-light.svg',
		dark.replaceAll('#FFF3D9', '#241D1B').replaceAll('#BE6C32', '#AD723A')
	);
}

// Supersample each size from the appropriate optical drawing. Leave the background full bleed
// on mobile so launchers can apply their own shape. The maskable foreground stays inside r=40%.
function render(size, scale = 1, radius = 0, mac = false) {
	const svg = size <= 24 ? small : master;
	const inset = 128 * (1 - scale);
	const width = size <= 64 ? size * 16 : size <= 512 ? size * 3 : size;
	const artwork = svg.slice(svg.indexOf('<path'), svg.lastIndexOf('</g></svg>'));
	if (!artwork.startsWith('<path id="letter"'))
		throw new Error('Expected the approved symbol group');
	const tile = `<rect width="256" height="256" rx="${radius}" fill="#111317"/><g transform="translate(${inset} ${inset}) scale(${scale})">${artwork}</g>`;
	const contents = mac ? `<g transform="translate(25 25) scale(.8046875)">${tile}</g>` : tile;
	const input = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width}" viewBox="0 0 256 256">${contents}</svg>`;
	return execFileSync(
		'magick',
		[
			'-background',
			'none',
			'-density',
			'96',
			'svg:-',
			'-filter',
			'Box',
			'-resize',
			String(size),
			'-depth',
			'8',
			'-strip',
			'png32:-'
		],
		{ input, maxBuffer: 16000000 }
	);
}

// Each ICO entry points to an independently rendered PNG, including the system tray sizes.
function ico(frames) {
	const directory = Buffer.alloc(6 + 16 * frames.length);
	directory.writeUInt16LE(1, 2);
	directory.writeUInt16LE(frames.length, 4);
	let offset = directory.length;
	const images = frames.map(([size, image], i) => {
		const pos = 6 + i * 16;
		directory[pos] = directory[pos + 1] = size % 256;
		directory.writeUInt16LE(1, pos + 4);
		directory.writeUInt16LE(32, pos + 6);
		directory.writeUInt32LE(image.length, pos + 8);
		directory.writeUInt32LE(offset, pos + 12);
		offset += image.length;
		return image;
	});
	return Buffer.concat([directory, ...images]);
}
function chunk(tag, content) {
	const header = Buffer.alloc(8);
	header.write(tag);
	header.writeUInt32BE(8 + content.length, 4);
	return Buffer.concat([header, content]);
}
const pwa = (name, data) => write('icons/pwa/' + name, data);
const favicons = [16, 32, 48].map((n) => [n, render(n)]);
for (const [n, png] of favicons) pwa('favicon-' + n + '.png', png);
pwa('favicon.ico', ico(favicons));
pwa('apple-touch-icon.png', render(180, 0.84));
for (const n of [192, 512]) {
	pwa('icon-' + n + '.png', render(n, 0.86));
	pwa('maskable-' + n + '.png', render(n, 0.66));
}
write('brand/icon.png', render(1240));
const windows = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256].map((n) => [
	n,
	render(n, n <= 24 ? 1 : 0.88, n <= 24 ? 38 : 48)
]);
write('icon.ico', ico(windows), desktop);
write('icon.png', render(512, 0.88, 48), desktop);
const types = {
	icp4: 16,
	icp5: 32,
	icp6: 64,
	ic07: 128,
	ic08: 256,
	ic09: 512,
	ic10: 1024,
	ic11: 32,
	ic12: 64,
	ic13: 256,
	ic14: 512
};
const mac = new Map();
const entries = Object.entries(types).map(([tag, n]) => {
	if (!mac.has(n)) mac.set(n, render(n, n <= 32 ? 0.96 : 0.88, 46, true));
	return chunk(tag, mac.get(n));
});
write('icon.icns', chunk('icns', Buffer.concat(entries)), desktop);
