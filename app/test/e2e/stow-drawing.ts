import { expect, type BrowserContext, type Page } from '@playwright/test';
import { decodePngBytes, encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { equipmentMode } from './immersive-helpers.ts';

/** Open an item's details from its tile menu without changing what is worn. */
export async function openItemDetails(page: Page, name: string) {
	await equipmentMode(page, 'Wardrobe');
	const more = page.getByRole('button', { name: `More options for ${name}`, exact: true }).first();
	await more.scrollIntoViewIfNeeded();
	await more.click();
	await page.getByRole('menuitem', { name: 'View and edit…', exact: true }).click();
	const dialog = page.locator('dialog.item-detail[open]');
	await expect(dialog).toBeVisible();
	return dialog;
}

/** PixelLab drawing stowed looks, in every tab of `context`: nothing leaves the machine. A drawing stays in progress until
 *  `finish`, which resolves once the app has been given the result: after an unfinished answer it asks again only a poll
 *  interval later, which is as long as a CI assertion waits. `posts` lists every request sent and `polls` how often an
 *  unfinished one was asked for. */
export async function mockStowDrawing(context: BrowserContext) {
	type Image = { type: 'base64'; base64: string };
	let delivered = () => {};
	const state = {
		posts: [] as string[],
		drawn: false,
		polls: 0,
		finish: () =>
			new Promise<void>((resolve) => {
				delivered = resolve;
				state.drawn = true;
			})
	};
	const results = new Map<string, Image>();
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request();
		const path = new URL(request.url()).pathname;
		if (path.endsWith('/balance'))
			return route.fulfill({
				json: {
					credits: { type: 'usd', usd: 0 },
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
				}
			});
		if (request.method() === 'POST') {
			state.posts.push(path);
			if (!path.endsWith('/edit-image-pro-flash')) return route.abort();
			// What the master call returns: the reference panel erased and one upright blade, the item's full length, alone in
			// the empty right panel (the square on the right, as tall as the canvas).
			const body = request.postDataJSON() as { image: Image };
			const image = await decodePngBytes(Buffer.from(body.image.base64, 'base64'));
			image.data.fill(0);
			const mid = image.w - Math.round(image.h / 2);
			for (let y = 3; y < image.h - 3; y++)
				for (let x = mid - 1; x <= mid + 1; x++)
					image.data.set([150, 150, 160, 255], (y * image.w + x) * 4);
			const job = `stow-job-${state.posts.length}`;
			results.set(job, {
				type: 'base64',
				base64: Buffer.from(await encodePngBytes(image)).toString('base64')
			});
			return route.fulfill({ status: 202, json: { background_job_id: job } });
		}
		const job = path.split('/background-jobs/')[1];
		const result = job && results.get(job);
		if (result && !state.drawn) {
			state.polls++;
			return route.fulfill({ json: { id: job, status: 'processing', created_at: '' } });
		}
		if (result) {
			await route.fulfill({
				json: {
					id: job,
					status: 'completed',
					created_at: '',
					usage: { type: 'generations', generations: 5 },
					last_response: { images: [result] }
				}
			});
			return delivered();
		}
		return route.abort();
	});
	await context.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key');
	});
	return state;
}
