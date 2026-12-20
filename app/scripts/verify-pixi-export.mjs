// Real pinned PixiJS renderer. Run from app/ with Node --experimental-transform-types.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { exportFiles } from '../src/lib/export/export.ts';
import { bakedSheetPath } from '../src/lib/export/paths.ts';
import { unzip } from '../src/lib/store/zip.ts';
import { reviewArchives } from './export-review-fixtures.mjs';

const version = '8.24.0';
const source = `https://cdn.jsdelivr.net/npm/pixi.js@${version}/dist/pixi.min.mjs`;
const expectedHash = 'd0bc562e9339a24c361f39f62728b9ee822d175d9f38bb299ec9b701ef6c05b5';
const vendor = new URL('../node_modules/.cache/export-review-pixi/', import.meta.url);
await mkdir(vendor, { recursive: true });
const bundleUrl = new URL(`pixi-${version}.mjs`, vendor);
let bundle;
try {
	bundle = await readFile(bundleUrl);
} catch (error) {
	if (error.code !== 'ENOENT') throw error;
	const response = await fetch(source);
	assert(response.ok, `Downloading PixiJS: HTTP ${response.status}`);
	bundle = Buffer.from(await response.arrayBuffer());
}
assert.equal(
	createHash('sha256').update(bundle).digest('hex'),
	expectedHash,
	'Pinned PixiJS bytes'
);
await writeFile(bundleUrl, bundle);

const archives = await reviewArchives('pixi', (await import('node:url')).fileURLToPath(vendor));
const layeredProject = structuredClone(archives[0].project);
layeredProject.manifest.rig.anchors = {
	hip: {
		walk: {
			south: [
				[32, 30],
				[32, 30]
			]
		},
		jump: {
			south: [
				[32, 30],
				[32, 30]
			]
		}
	}
};
const action = await exportFiles(layeredProject, {
	engines: ['pixi'],
	baked: true,
	actionLayering: { waist: 0, walk: ['walk'], attacks: ['jump'] }
});
assert.deepEqual(action.errors, []);

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
	for (const archive of [
		...archives,
		{ label: 'moving action', files: new Map(action.entries.map(({ name, data }) => [name, data])) }
	]) {
		const files = archive.files ?? (await unzip(archive.zip));
		const manifest = JSON.parse(new TextDecoder().decode(files.get('manifest.json')));
		const baked = Object.fromEntries(
			manifest.presets.map(({ id }) => [
				id,
				Object.fromEntries(
					manifest.rig.animations.map((clip) => [clip.id, bakedSheetPath(id, clip.id)])
				)
			])
		);
		const page = await browser.newPage();
		try {
			await page.route('**/*', (route) => {
				const url = new URL(route.request().url());
				if (url.origin !== 'https://game.test') return route.abort();
				const name = decodeURIComponent(url.pathname.slice(1));
				if (!name)
					return route.fulfill({
						contentType: 'text/html',
						body: '<!doctype html><title>PixiJS export check</title>'
					});
				const bytes = name === 'pixi.mjs' ? bundle : files.get(name);
				return bytes
					? route.fulfill({
							body: Buffer.from(bytes),
							contentType: name.endsWith('.mjs')
								? 'text/javascript'
								: name.endsWith('.png')
									? 'image/png'
									: 'application/json'
						})
					: route.fulfill({ status: 404 });
			});
			await page.goto('https://game.test/');
			const result = await page.evaluate(
				async ({ baked, version, layered }) => {
					const PIXI = await import('/pixi.mjs');
					const { decodePngBytes } = await import('/pixi/paperdoll.mjs');
					const { createPixiPaperdoll, loadPaperdoll } = await import('/pixi/pixi-paperdoll.mjs');
					const asset = await loadPaperdoll('/manifest.json');
					const m = asset.manifest,
						rig = m.rig;
					const rows = m.export.rows ?? rig.directions.map(({ id }) => id);
					const { w, h } = m.export.bakedCell;
					const pivot = m.export.bakedPivot;
					const scale = 2;
					const app = new PIXI.Application();
					await app.init({
						width: w * scale,
						height: h * scale,
						preference: 'webgl',
						antialias: false
					});
					const assert = (condition, problem) => {
						if (!condition) throw new Error(problem);
					};
					assert(PIXI.VERSION === version, 'Unexpected PixiJS version');
					const actor = createPixiPaperdoll(PIXI, asset);
					const background = new PIXI.Graphics().rect(0, 0, w * scale, h * scale).fill(0x000000);
					app.stage.addChild(background, actor.sprite);
					actor.sprite.position.set(pivot.x * scale, pivot.y * scale);
					actor.sprite.scale.set(scale);
					const readPixels = ({ w: width, h: height } = { w, h }) =>
						app.renderer.extract.pixels({
							target: app.stage,
							frame: new PIXI.Rectangle(0, 0, width * scale, height * scale),
							clearColor: 0x000000,
							antialias: false
						}).pixels;
					const mismatch = (
						actual,
						packed,
						column,
						row,
						flip,
						{ w: width, h: height } = { w, h }
					) => {
						if (actual.length !== width * height * scale * scale * 4) return 'Wrong readback size';
						for (let y = 0; y < height * scale; y++)
							for (let x = 0; x < width * scale; x++) {
								const local = Math.floor(x / scale);
								const sx = column * width + (flip ? width - 1 - local : local);
								const sy = row * height + Math.floor(y / scale);
								const from = (sy * packed.w + sx) * 4,
									to = (y * width * scale + x) * 4;
								const alpha = packed.data[from + 3];
								const want = [0, 1, 2].map((channel) =>
									Math.round((packed.data[from + channel] * alpha) / 255)
								);
								if (
									want.some((value, channel) => Math.abs(actual[to + channel] - value) > 1) ||
									actual[to + 3] !== 255
								)
									return { x, y, actual: [...actual.slice(to, to + 4)], want: [...want, 255] };
							}
						return null;
					};
					let compared = 0;
					for (const preset of m.presets) {
						actor.doll.applyPreset(preset.id);
						for (const clip of rig.animations) {
							const response = await fetch(baked[preset.id][clip.id]);
							assert(response.ok, 'Missing baked reference');
							const sheet = await decodePngBytes(new Uint8Array(await response.arrayBuffer()));
							for (const dir of rig.directions) {
								if (clip.directions && !clip.directions.includes(dir.id)) continue;
								const flip = !rows.includes(dir.id);
								const row = rows.indexOf(flip ? dir.mirrorOf : dir.id);
								actor.doll.play(clip.id, dir.id, true);
								actor.sync();
								for (const { cell, ms } of clip.frames) {
									assert(actor.doll.cell === cell, `Timing of ${clip.id}/${dir.id}/${cell}`);
									const diff = mismatch(readPixels(), sheet, cell, row, flip);
									assert(
										!diff,
										`Pixels of ${preset.id}/${clip.id}/${dir.id}/${cell}: ${JSON.stringify(diff)}`
									);
									if (!compared) {
										const texture = actor.sprite.texture;
										actor.sync();
										assert(
											actor.sprite.texture === texture,
											'Unchanged frame replaced its texture'
										);
										actor.sprite.pivot.x++;
										assert(
											mismatch(readPixels(), sheet, cell, row, flip),
											'Pivot negative control'
										);
										actor.sprite.pivot.x--;
										const { resource, width, height, format, alphaMode } = texture.source;
										const linear = new PIXI.Texture({
											source: new PIXI.BufferImageSource({
												resource,
												width,
												height,
												format,
												alphaMode,
												scaleMode: 'linear'
											})
										});
										actor.sprite.texture = linear;
										assert(
											mismatch(readPixels(), sheet, cell, row, flip),
											'Sampling negative control'
										);
										actor.sprite.texture = texture;
										linear.destroy(true);
									}
									actor.update(ms);
									compared++;
								}
								assert(actor.doll.completed === !clip.loop, `Loop flag of ${clip.id}`);
								assert(
									actor.doll.cell === clip.frames[clip.loop ? 0 : clip.frames.length - 1].cell,
									'End of playlist'
								);
							}
						}
					}
					if (layered) {
						const { walk, action, direction } = m.actionLayers.pairs[0];
						actor.doll.play(walk, direction);
						actor.update(rig.animations.find(({ id }) => id === walk).frames[0].ms);
						assert(
							actor.doll.playAction(action, direction) === 'full',
							'Full action negative control'
						);
						actor.sync();
						const full = readPixels();
						actor.doll.cancelAction();
						actor.doll.setActionLayering(true);
						assert(actor.doll.playAction(action, direction) === 'layered', 'Missing moving action');
						actor.sync();
						const frame = actor.doll.frame();
						actor.sprite.position.set(frame.x * scale, frame.y * scale);
						assert(!mismatch(readPixels(frame), frame, 0, 0, false, frame), 'Moving action pixels');
						assert(
							mismatch(full, frame, 0, 0, false, frame),
							'Ignoring action layering must change pixels'
						);
						// Move the upper draw outside the previous union to exercise live texture replacement.
						for (const offset of m.actionLayers.pairs[0].cells) if (offset) offset.x -= w;
						actor.doll.cancelAction();
						actor.sync();
						const oldTexture = actor.sprite.texture;
						const oldSource = oldTexture.source;
						assert(
							actor.doll.playAction(action, direction) === 'layered',
							'Missing resized action'
						);
						actor.sync();
						assert(
							actor.sprite.texture !== oldTexture && oldTexture.destroyed && oldSource.destroyed,
							'Action resize leaked the old texture'
						);
						const resized = actor.doll.frame();
						assert(
							resized.x !== frame.x && actor.sprite.pivot.x === resized.x,
							'Action pivot did not move'
						);
						assert(
							actor.sprite.pivot.y === resized.y,
							'Action height changed the pivot incorrectly'
						);
						actor.sprite.position.set(resized.x * scale, resized.y * scale);
						background
							.clear()
							.rect(0, 0, resized.w * scale, resized.h * scale)
							.fill(0x000000);
						assert(
							!mismatch(readPixels(resized), resized, 0, 0, false, resized),
							'Resized action pixels'
						);
					}
					const second = createPixiPaperdoll(PIXI, asset);
					const clip = rig.animations[0];
					second.doll.play(clip.id, clip.directions?.[0] ?? rig.directions[0].id);
					second.sync();
					const secondTexture = second.sprite.texture;
					const firstTexture = actor.sprite.texture;
					actor.sprite.destroy();
					actor.destroy();
					try {
						actor.update(0);
						throw new Error('Destroyed actor still accepts updates');
					} catch (error) {
						assert(error.message.includes('actor has been destroyed'), error.message);
					}
					assert(
						firstTexture.destroyed,
						'An actor whose Sprite was destroyed leaked its own texture'
					);
					assert(
						!secondTexture.destroyed,
						'Destroying one actor destroyed another actor’s texture'
					);
					second.update(clip.frames[0].ms);
					second.destroy();
					app.destroy();
					return compared;
				},
				{ baked, version, layered: archive.label === 'moving action' }
			);
			console.log(`${archive.label}: ${result} PixiJS WebGL frame comparisons passed.`);
		} finally {
			await page.close();
		}
	}
	console.log(`PixiJS ${version}, SHA-256 ${expectedHash}`);
} finally {
	await browser.close();
}
