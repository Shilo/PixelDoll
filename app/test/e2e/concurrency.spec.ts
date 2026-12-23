import {
	controlAt,
	enterStudio,
	equipmentMode,
	newItem,
	openItemSection,
	openStudio,
	pointOf,
	reloadStudio,
	watchArrival
} from './immersive-helpers.ts';
import { followerTab, queueOwner } from './queue-lock.ts';
import { mockStowDrawing, openItemDetails } from './stow-drawing.ts';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

test('Studio and Motion Lab lead only their own queues with real browser locks, Lab first: true', async ({
	context,
	page
}) => {
	const network: string[] = [],
		errors: string[] = [];
	await context.addInitScript(() => localStorage.setItem('pixeldoll.agentKey', 'off'));
	await context.route('https://api.pixellab.ai/**', (route) => {
		network.push(route.request().url());
		return route.abort();
	});
	await context.route('**/queue-review-empty', (route) =>
		route.fulfill({
			contentType: 'text/html',
			body: '<!doctype html><title>Offline queue ownership</title>'
		})
	);
	const other = await context.newPage();
	for (const tab of [page, other]) {
		tab.on('pageerror', (e) => errors.push(e.message));
		await tab.goto('/queue-review-empty');
	}
	const launch = async (tab: typeof page, lab: boolean) =>
		tab.evaluate(async (lab) => {
			const queuePath = '/src/lib/pixellab/queue.ts',
				{ Queue, MOTION_LAB_TAG } = await import(queuePath);
			const queue = new Queue({
				...(lab
					? { recordTag: MOTION_LAB_TAG, lockName: MOTION_LAB_TAG, channel: MOTION_LAB_TAG }
					: {}),
				api: async <T>(_key: string, method: string, path: string): Promise<T> =>
					path === '/balance'
						? ({
								subscription: {
									status: 'active',
									plan: 'Tier 3',
									generations: 1000,
									total: 1000
								},
								credits: { usd: 0 }
							} as T)
						: method === 'POST'
							? ({ usage: { type: 'generations', generations: 0 } } as T)
							: ({} as T)
			});
			queue.setKey('synthetic-offline-key');
			await queue.connect();
			const record = await queue.enqueue(
				{ method: 'POST', path: '/inpaint-v3', body: { seed: lab ? 1 : 2 } },
				{ tag: lab ? MOTION_LAB_TAG : 'studio-review' }
			);
			await queue.tick();
			(window as unknown as { reviewQueue: InstanceType<typeof Queue> }).reviewQueue = queue;
			return { role: queue.role, id: record.id };
		}, lab);
	const a = await launch(page, true),
		b = await launch(other, false);
	expect(a.role).toBe('leader');
	expect(b.role).toBe('leader');
	for (const [tab, lab] of [
		[page, true],
		[other, false]
	] as const) {
		const owned = await tab.evaluate(async () => {
			const queue = (
				window as unknown as {
					reviewQueue: {
						load(): Promise<void>;
						snapshot(): { jobs: { id: string; tag?: string; state: string }[] };
						disconnect(): void;
					};
				}
			).reviewQueue;
			await queue.load();
			const records = queue.snapshot().jobs;
			queue.disconnect();
			return records;
		});
		expect(owned.some((r) => r.id === (lab ? a.id : b.id) && r.state === 'done')).toBe(true);
		expect(owned.some((r) => r.tag === (lab ? 'studio-review' : 'motion-lab-2026-10-28'))).toBe(
			false
		);
	}
	expect(network).toEqual([]);
	expect(errors).toEqual([]);
});

test('account capacity, two-tab leadership, busy waiting and recovery work through Studio', async ({
	page,
	context
}) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	// Second safety barrier: no real API traffic can leave this test.
	await context.route('https://api.pixellab.ai/**', (route) => route.abort());
	await page.goto('/test/fixtures/concurrency.html');
	await expect(page.getByTestId('queue-capacity')).toHaveText('Up to 20 jobs at once.');
	await page.locator('#tier0').click();
	await expect(page.getByTestId('queue-capacity')).toHaveText('Up to 1 job at once.');
	await page.locator('#tier1').click();
	await expect(page.getByTestId('queue-capacity')).toHaveText('Up to 8 jobs at once.');
	await page.locator('#tier2').click();
	await expect(page.getByTestId('queue-capacity')).toHaveText('Up to 10 jobs at once.');
	await page.locator('#tier3').click();
	const second = await context.newPage();
	await second.goto('/test/fixtures/concurrency.html');
	await expect(second.locator('#stats')).toContainText('follower');
	await expect(second.getByTestId('queue-capacity')).toHaveText('Up to 20 jobs at once.');
	await page.locator('#busy').click();
	await second.locator('#enqueue').click();
	await expect(page.locator('p[role="status"]')).toContainText('PixelLab is busy', {
		timeout: 10_000
	});
	await expect(second.locator('p[role="status"]')).toContainText('PixelLab is busy');
	await expect(page.locator('#stats')).toContainText('0 remote');
	await page.locator('#release').click();
	await expect(page.locator('#stats')).toContainText('20 remote', { timeout: 35_000 });
	await page.locator('#complete').click();
	await expect(page.getByText('Nothing generating.', { exact: true })).toBeVisible({
		timeout: 20_000
	});
	await expect(page.locator('.act-group').filter({ hasText: 'Recent' })).not.toContainText(
		'failed'
	);
	await page.getByRole('button', { name: 'Close', exact: true }).click();
	await page.locator('#activity').click();
	await expect(page.getByTestId('queue-capacity')).toHaveText('Up to 20 jobs at once.');
	expect(errors).toEqual([]);
});

test('Free/Trial is a valid connection, and equipment shows Tier 1 required without sending a request', async ({
	page,
	context
}) => {
	const posts: string[] = [];
	let upgraded = false;
	await context.route('https://www.pixellab.ai/**', (route) =>
		route.fulfill({ contentType: 'text/html', body: '<title>PixelLab plans</title>' })
	);
	await context.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await context.route('https://api.pixellab.ai/**', async (route) => {
		if (route.request().method() === 'GET')
			return route.fulfill({
				json: {
					subscription: {
						status: upgraded ? 'active' : 'trial',
						plan: upgraded ? 'Tier 1' : 'Free trial',
						generations: 40,
						total: 40
					},
					credits: { usd: 100 }
				}
			});
		posts.push(new URL(route.request().url()).pathname);
		return route.abort();
	});
	await openStudio(page, '/#/');
	await newItem(page, 'Head');
	await page.getByRole('button', { name: 'Copy the demo body', exact: true }).click();
	const prompt = page.getByRole('textbox', { name: 'Describe the item', exact: true });
	await prompt.fill('A red wizard hat');
	await page.getByRole('button', { name: /^Make / }).click();
	const connect = page.getByRole('dialog', { name: 'Connect PixelLab', exact: true });
	await expect(connect.getByRole('link', { name: /^PixelLab Tier 1 required/ })).toBeVisible();
	await expect(connect.getByText('The free trial does not cover this action.')).toBeVisible();
	await expect(connect.getByRole('link', { name: 'Start free trial' })).toBeVisible();
	await connect
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('offline-fixture-not-a-key');
	await connect.getByRole('switch', { name: 'Remember on this device' }).check();
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(connect.getByRole('status')).toContainText('Your key is valid');
	await expect(connect.getByText('PixelLab Tier 1 required', { exact: true })).toBeVisible();
	await connect.getByRole('button', { name: 'Continue with limited access', exact: true }).click();
	await expect(connect).toHaveCount(0);
	// Connect opened over New item, which is still there with its input.
	await expect(prompt).toBeVisible();
	await expect(prompt).toHaveValue('A red wizard hat');
	await expect(page.getByText('PixelLab Tier 1 required', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: /^Make / })).toBeDisabled();
	const plans = page.getByRole('link', { name: /^PixelLab Tier 1 required\. View plans/ });
	await expect(plans).toHaveAttribute('href', 'https://www.pixellab.ai/#pricing');
	await expect(plans).toHaveAttribute('target', '_blank');
	await expect(plans.getByText('PixelLab Tier 1 required', { exact: true })).toBeVisible();
	await expect(plans.locator('a, button')).toHaveCount(0);
	await plans.focus();
	await expect(plans).toBeFocused();
	const openedPlans = page.waitForEvent('popup');
	await plans.press('Enter');
	const plansPage = await openedPlans;
	await expect(plansPage).toHaveURL('https://www.pixellab.ai/#pricing');
	await plansPage.close();
	await expect(connect).toHaveCount(0);
	upgraded = true;
	await reloadStudio(page);
	await newItem(page, 'Head');
	await prompt.fill('A red wizard hat');
	await expect(page.getByRole('button', { name: /^Make / })).toBeEnabled();
	await expect(page.getByText('PixelLab Tier 1 required', { exact: true })).toHaveCount(0);
	await expect(plans).toHaveCount(0);
	expect(posts).toEqual([]);
});

test('a Free/Trial connection resumes a permitted pending enhancement', async ({
	page,
	context
}) => {
	const posts: string[] = [];
	await context.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await context.route('https://api.pixellab.ai/**', async (route) => {
		if (route.request().method() === 'GET')
			return route.fulfill({
				json: {
					subscription: { status: 'trial', plan: 'Free trial', generations: 40, total: 40 },
					credits: { usd: 0 }
				}
			});
		posts.push(new URL(route.request().url()).pathname);
		return route.fulfill({
			json: {
				enhanced_prompt: 'A patient elf with freckles',
				usage: { type: 'generations', generations: 0.05 }
			}
		});
	});
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	const sheet = page.getByRole('region', { name: 'New character', exact: true });
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('A patient elf');
	await sheet.getByRole('button', { name: 'Enhance', exact: true }).click();
	const connect = page.getByRole('dialog', { name: 'Connect PixelLab', exact: true });
	await connect
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('offline-fixture-not-a-key');
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(sheet.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
	expect(posts).toEqual(['/v2/enhance-character-v3-prompt']);
});

test('a stop from a second tab says PixelLab did not confirm it when the running tab’s stop is refused', async ({
	page,
	context
}) => {
	const network: string[] = [],
		errors: string[] = [];
	// Second safety barrier: the fixture answers PixelLab in the page, so nothing may reach the network.
	await context.route('https://api.pixellab.ai/**', (route) => {
		network.push(route.request().url());
		return route.abort();
	});
	await page.goto('/test/fixtures/concurrency.html');
	await expect(page.locator('#stats')).toContainText('leader');
	const second = await context.newPage();
	for (const tab of [page, second]) tab.on('pageerror', (e) => errors.push(e.message));
	await second.goto('/test/fixtures/concurrency.html');
	await expect(second.locator('#stats')).toContainText('follower');
	await second.locator('#enqueue').click();
	await expect(page.locator('#stats')).toContainText('20 remote', { timeout: 35_000 });
	// The leader's stop request is refused, so PixelLab never confirms it.
	const deletes = await page.evaluateHandle(() => {
		const sent: string[] = [],
			fixtureFetch = window.fetch;
		window.fetch = (input, init) => {
			if (init?.method !== 'DELETE') return fixtureFetch(input, init);
			sent.push(String(input));
			return Promise.resolve(Response.json({ detail: 'Fixture refusal' }, { status: 500 }));
		};
		return sent;
	});
	const generating = second.locator('.act-group').filter({ hasText: 'Generating' });
	const stop = generating.getByRole('button', { name: 'Stop', exact: true }).first();
	await expect(stop).toBeEnabled();
	await stop.click();
	await expect(
		second.getByText(
			'PixelLab did not confirm the stop, so it may still run and charge. Check Activity.',
			{ exact: true }
		)
	).toBeVisible();
	expect(await deletes.evaluate((sent) => sent.length)).toBeGreaterThan(0);
	expect(network).toEqual([]);
	expect(errors).toEqual([]);
});

test('Stop all from a second tab stops every running, starting and waiting job after one cost warning, and they stay stopped after a reload', async ({
	page,
	context
}) => {
	const network: string[] = [],
		errors: string[] = [];
	// Second safety barrier: the fixture answers PixelLab in the page, so nothing may reach the network.
	await context.route('https://api.pixellab.ai/**', (route) => {
		network.push(route.request().url());
		return route.abort();
	});
	await page.goto('/test/fixtures/concurrency.html');
	await expect(page.locator('#stats')).toContainText('leader');
	const second = await context.newPage();
	for (const tab of [page, second]) tab.on('pageerror', (e) => errors.push(e.message));
	await second.goto('/test/fixtures/concurrency.html');
	await expect(second.locator('#stats')).toContainText('follower');
	const deletes = await page.evaluateHandle(() => {
		const sent: string[] = [],
			fixtureFetch = window.fetch;
		let posts = 0;
		window.fetch = async (input, init) => {
			if (init?.method === 'DELETE') sent.push(String(input));
			// One job is still being sent when Stop all opens: its POST waits until the test releases it.
			if (init?.method === 'POST' && String(input).includes('api.pixellab.ai') && ++posts === 20)
				await new Promise<void>(
					(resolve) => ((window as unknown as { releasePost: () => void }).releasePost = resolve)
				);
			return fixtureFetch(input, init);
		};
		return sent;
	});
	await second.locator('#enqueue').click();
	// Tier 3 runs 20 at once, so 5 of the 25 wait; the 20th is held while it is sent.
	await expect(page.locator('#stats')).toContainText('19 remote', { timeout: 35_000 });
	const states = () =>
		page.evaluate(async () => {
			const queuePath = '/src/lib/pixellab/queue.ts';
			const { queue } = (await import(
				queuePath
			)) as typeof import('../../src/lib/pixellab/queue.ts');
			return queue
				.snapshot()
				.jobs.map((job) => job.state)
				.sort()
				.join(' ');
		});
	// Every other accepted job has its receipt; the held one is still starting when the confirmation counts them.
	await expect
		.poll(states, { timeout: 15_000 })
		.toBe([...Array(5).fill('queued'), ...Array(19).fill('running'), 'submitting'].join(' '));
	const activity = second.getByRole('dialog', { name: 'Activity', exact: true });
	// By section title: a starting job's row also says "Waiting for PixelLab".
	const section = (title: RegExp) =>
		activity
			.locator('.act-group')
			.filter({ has: second.locator('.section-title').filter({ hasText: title }) });
	const generatingSection = section(/^Generating$/),
		waitingSection = section(/^Waiting$/);
	await expect(generatingSection).toBeVisible();
	await expect(waitingSection).toBeVisible();
	// A starting job can be stopped too, and says that its stop may wait for PixelLab.
	await expect(activity.locator('#activity-submitting-stop')).toHaveText(
		'Stop may wait for PixelLab. Requests already sent may still finish and charge.'
	);
	const starting = activity.locator('.act-group li').filter({ hasText: 'Waiting for PixelLab' });
	await expect(starting.getByRole('button', { name: 'Stop', exact: true })).toBeEnabled();
	await expect(
		activity.getByText(
			'Stopping keeps art that already arrived but does not refund generations already used.',
			{ exact: true }
		)
	).toBeVisible();
	// Record each stop the leading tab carries out on a job it is still sending.
	await page.evaluate(async () => {
		const queuePath = '/src/lib/pixellab/queue.ts';
		const { queue } = (await import(queuePath)) as typeof import('../../src/lib/pixellab/queue.ts');
		const cancel = queue.cancel.bind(queue),
			seen: string[] = [];
		(window as unknown as { startingStops: string[] }).startingStops = seen;
		queue.cancel = (id, queuedOnly) => {
			const starting = queue.snapshot().jobs.find((job) => job.id === id)?.state === 'submitting';
			const stop = cancel(id, queuedOnly);
			if (starting) seen.push(id);
			return stop;
		};
	});
	await activity.getByRole('button', { name: 'Stop all', exact: true }).click();
	const confirm = second.getByRole('alertdialog', { name: 'Stop all 25 jobs?', exact: true });
	await expect(confirm).toContainText(
		'Only the jobs listed now stop. Steps that start later keep running and can use more generations. Art that already arrived is kept. Generations already used are not refunded, and requests already sent may still finish and charge.'
	);
	await confirm.getByRole('button', { name: 'Stop all', exact: true }).click();
	// The held POST leaves only after the stop: PixelLab accepts it, and the leading tab stops it as well.
	await expect(starting.getByText('Stopping…', { exact: true })).toBeVisible();
	// Release only once the leading tab has the stop for the job it is still sending.
	await expect
		.poll(() =>
			page.evaluate(() => (window as unknown as { startingStops: string[] }).startingStops.length)
		)
		.toBe(1);
	await page.evaluate(() => (window as unknown as { releasePost: () => void }).releasePost());
	await expect(generatingSection).toHaveCount(0);
	await expect(waitingSection).toHaveCount(0);
	await expect(activity.getByRole('button', { name: 'Stop all', exact: true })).toHaveCount(0);
	// The leading tab stopped each of the 20 jobs PixelLab accepted, the late one included, exactly once; every job is
	// canceled, none failed or resent.
	const stopped = await deletes.evaluate((sent) => sent.map((url) => url.split('/').at(-1)!));
	const accepted = await page.evaluate(
		() =>
			(JSON.parse(localStorage.getItem('pixeldoll.capacityFixture')!) as { jobs: string[] }).jobs
	);
	expect(accepted).toHaveLength(20);
	expect([...stopped].sort()).toEqual([...accepted].sort());
	await expect.poll(states).toBe(Array(25).fill('canceled').join(' '));
	// The stops are stored: after a reload of the only tab left, nothing resumes and no waiting job is sent.
	await second.close();
	await page.reload();
	await expect(page.locator('#stats')).toContainText('leader');
	await expect.poll(states).toBe(Array(25).fill('canceled').join(' '));
	// A resend would happen on the queue's first ticks after load; give them time before checking none was sent.
	await page.waitForTimeout(1500);
	await expect(page.locator('#stats')).toContainText('20 POSTs');
	expect(network).toEqual([]);
	expect(errors).toEqual([]);
});

test('a follower tab lists the move another tab is running in Moves, read-only, and shows its outcome', async ({
	page,
	context
}) => {
	const requests: string[] = [];
	await context.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await context.route('https://api.pixellab.ai/**', (route) => {
		requests.push(route.request().url());
		return route.abort();
	});
	const follower = await followerTab(page, context);
	// Let the leading tab finish its startup resumes before writing a record it would otherwise resume.
	await page.waitForTimeout(1000);
	const projectId = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts';
		const state = (await import(statePath)) as typeof import('../../src/studio/state.svelte.ts');
		return state.copyDemo();
	});
	await follower.evaluate(async (id) => {
		const statePath = '/src/studio/state.svelte.ts';
		const state = (await import(statePath)) as typeof import('../../src/studio/state.svelte.ts');
		await state.refreshProjects();
		await state.openProject(id);
	}, projectId);
	// The stored record the leading tab writes while a move runs; writing it makes no PixelLab calls.
	await page.evaluate(async (projectId) => {
		const dbPath = '/src/lib/store/db.ts';
		const db = (await import(dbPath)) as typeof import('../../src/lib/store/db.ts');
		await db.put('projects', 'studio-move', {
			id: 'studio-move',
			spec: { id: 'spin', frames: 4, items: [], seed: 987654 },
			projectId,
			status: 'running',
			requestText: db.REQUEST_TEXT,
			queued: [
				{
					projectId,
					spec: { id: 'jump', frames: 4, items: ['helmet'], itemsOnly: true, seed: 987655 }
				}
			]
		});
	}, projectId);
	await equipmentMode(follower, 'Moves');
	const rows = follower.locator('.move-list .move-row');
	await expect(rows.filter({ hasText: 'Spin' })).toContainText('Running in another tab', {
		timeout: 10_000
	});
	await expect(rows.filter({ hasText: 'Jump' })).toContainText('Queued in another tab');
	await expect(rows.filter({ hasText: 'Spin' })).toHaveCSS('pointer-events', 'none');
	await expect(follower.getByRole('dialog', { name: 'New move', exact: true })).toHaveCount(0);
	// The leading tab saves the finished move for review on the character and clears the stored record. The follower
	// re-reads the character and shows the review; it never starts or queues anything here.
	await page.evaluate(async (projectId) => {
		const dbPath = '/src/lib/store/db.ts';
		const db = (await import(dbPath)) as typeof import('../../src/lib/store/db.ts');
		await db.update<Record<string, unknown>>('projects', projectId, (record) => ({
			...record,
			moveReviews: { spin: { spec: { id: 'spin', frames: 4, items: [], seed: 987654 } } }
		}));
		await db.del('projects', 'studio-move');
	}, projectId);
	await expect(rows.filter({ hasText: 'Spin' })).toContainText('Review move', {
		timeout: 10_000
	});
	await expect(rows.filter({ hasText: 'Running in another tab' })).toHaveCount(0);
	await expect(rows.filter({ hasText: 'Jump' })).toHaveCount(0);
	expect(requests).toEqual([]);
});

async function openFollowerDirections(page: Page, follower: Page) {
	await newItem(page, 'Head');
	await page.getByRole('button', { name: 'Copy the demo body', exact: true }).click();
	// The copy opens, and New item starts again for it; Escape leaves to the Studio.
	await expect(page.locator('.creation-caption')).toHaveText('for Adventurer copy');
	await page.keyboard.press('Escape');
	await expect(page.locator('.project-btn')).toContainText('Adventurer copy');
	await reloadStudio(follower);
	await follower.locator('.project-btn').click();
	await follower
		.getByRole('button', { name: 'More actions for Adventurer copy', exact: true })
		.click();
	await follower.getByRole('menuitem', { name: 'View and edit…', exact: true }).click();
	const details = follower.locator('dialog.character-window[open]');
	await openItemSection(details, 'Frame & directions');
	await details.getByRole('button', { name: /^Directions/ }).click();
	const directions = follower.getByRole('dialog', { name: 'Directions', exact: true });
	await expect(page).toHaveTitle('PixelDoll');
	await expect(directions).toContainText('Manage characters in the other PixelDoll tab');
	await expect(directions).toContainText('Look for “PixelDoll” in your browser');
	await directions.getByRole('button', { name: 'North direction', exact: true }).click();
	const review = directions.getByRole('button', { name: 'Review removal' });
	await expect(review).toBeDisabled();
	return { directions, review };
}

test('tab titles stay unique through simultaneous opens, slot reuse, and reload', async ({
	page,
	context
}) => {
	await context.addInitScript(() => localStorage.setItem('pixeldoll.agentKey', 'off'));
	await context.route('https://api.pixellab.ai/**', (route) => route.abort());
	await openStudio(page, '/');
	await page.waitForFunction(() => sessionStorage.getItem('pixeldoll.tabNumber') === '1');
	await expect(page).toHaveTitle('PixelDoll');

	const followers = await Promise.all([context.newPage(), context.newPage()]);
	await Promise.all(followers.map((tab) => openStudio(tab, '/')));
	await expect
		.poll(async () => (await Promise.all(followers.map((tab) => tab.title()))).sort())
		.toEqual(['PixelDoll (2)', 'PixelDoll (3)']);

	await page.close();
	await Promise.all(
		followers.map(async (tab) => {
			const title = await tab.title();
			await reloadStudio(tab);
			await expect(tab).toHaveTitle(title);
		})
	);

	// A popup inherits the opener's session storage, including its tab number preference.
	const opened = followers[0].waitForEvent('popup');
	await followers[0].evaluate(() => {
		window.open(location.href);
	});
	const reopened = await opened;
	await enterStudio(reopened);
	await reopened.waitForFunction(() => sessionStorage.getItem('pixeldoll.tabNumber') === '1');
	await expect(reopened).toHaveTitle('PixelDoll');
	await expect
		.poll(async () => (await Promise.all(followers.map((tab) => tab.title()))).sort())
		.toEqual(['PixelDoll (2)', 'PixelDoll (3)']);

	await reopened.close();
	await openStudio(followers[0], '/?fresh-navigation');
	await followers[0].waitForFunction(() => sessionStorage.getItem('pixeldoll.tabNumber') === '1');
	await expect(followers[0]).toHaveTitle('PixelDoll');
});

test('an open Directions dialog unblocks after the idle queue owner closes', async ({
	page,
	context
}) => {
	await context.addInitScript(() => localStorage.setItem('pixeldoll.agentKey', 'off'));
	await context.route('https://api.pixellab.ai/**', (route) => route.abort());
	const follower = await followerTab(page, context);
	const { directions, review } = await openFollowerDirections(page, follower);
	const blocked = directions.getByRole('status');

	// Pause delivery of the last takeover read so the open sheet observes the guard while recovery is in progress.
	const recovery = await follower.evaluateHandle(() => {
		const get = IDBObjectStore.prototype.get;
		let markReady!: () => void;
		let release!: () => void;
		const ready = new Promise<void>((resolve) => (markReady = resolve));
		const released = new Promise<void>((resolve) => (release = resolve));
		IDBObjectStore.prototype.get = function (key) {
			const request = get.call(this, key);
			if (this.name === 'projects' && key === 'studio-setup') {
				IDBObjectStore.prototype.get = get;
				const transaction = this.transaction;
				transaction.addEventListener(
					'complete',
					(event) => {
						event.stopImmediatePropagation();
						markReady();
						void released.then(() => transaction.oncomplete?.call(transaction, event));
					},
					{ once: true }
				);
			}
			return request;
		};
		return { ready, release };
	});
	await page.close();
	await recovery.evaluate(({ ready }) => ready);
	await expect(blocked).toHaveText('Checking for saved work in this tab.');
	await expect(review).toBeDisabled();
	expect(
		await follower.evaluate(async () => {
			const path = '/src/studio/state.svelte.ts';
			const { withStateHandoff } = (await import(
				path
			)) as typeof import('../../src/studio/state.svelte.ts');
			let started = false;
			withStateHandoff(() => {
				started = true;
			});
			return started;
		})
	).toBe(false);
	// The rejected action has its own notification. Dismiss it so the final count tests the recovery guard.
	await directions.getByRole('button', { name: 'Dismiss notification', exact: true }).click();
	await expect(blocked).toHaveText('Checking for saved work in this tab.');
	await recovery.evaluate(({ release }) => release());

	await expect(blocked).toHaveCount(0);
	await expect(directions.getByRole('button', { name: 'View pending work' })).toHaveCount(0);
	await expect(review).toBeEnabled();
});

/** For what follows work.finish(): the leading tab asks PixelLab about a job only every 5 seconds (POLL_MS), then saves the
 *  result and starts the next one, which takes longer than CI's default wait. */
const expectAfterPoll = expect.configure({ timeout: 15_000 });

/** A Studio with a copied character, beside a second tab whose jobs run through the real queue. PixelLab's replies wait
 *  for the test, so each job starts and ends when it says. */
async function studioBesideWork(
	page: Page,
	context: BrowserContext,
	plan = 'Tier 3: Pixel Architect'
) {
	const jobs = new Map<string, string>(),
		finished = new Set<string>(),
		stopped: string[] = [];
	await context.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem('pixellabApiKey', 'test-only-steady-window-key');
	});
	await context.route('https://api.pixellab.ai/**', (route) => {
		const request = route.request(),
			id = new URL(request.url()).pathname.split('/').pop()!;
		if (id === 'balance')
			return route.fulfill({
				json: {
					credits: { type: 'usd', usd: 0 },
					subscription: { status: 'active', plan, generations: 900, total: 1000 }
				}
			});
		if (request.method() === 'POST') {
			const job = crypto.randomUUID();
			jobs.set((request.postDataJSON() as { description: string }).description, job);
			return route.fulfill({ status: 202, json: { background_job_id: job } });
		}
		if (request.method() === 'DELETE') {
			stopped.push(id);
			return route.fulfill({ json: {} });
		}
		return route.fulfill({
			json: finished.has(id)
				? {
						id,
						status: 'completed',
						last_response: {
							images: [
								{
									type: 'base64',
									base64:
										'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='
								}
							]
						}
					}
				: { id, status: 'processing' }
		});
	});
	const other = await followerTab(page, context);
	const character = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		const state = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
		return state.copyDemo();
	});
	await page.bringToFront();
	const records = new Map<string, string>();
	return {
		character,
		stopped,
		job: (label: string) => jobs.get(label),
		async start(label: string) {
			const id = await other.evaluate(async (label) => {
				const path = '/src/lib/pixellab/queue.ts';
				const { queue } = (await import(path)) as typeof import('../../src/lib/pixellab/queue.ts');
				const record = await queue.enqueue(
					{ method: 'POST', path: '/create-character-v3', body: { description: label } },
					{ tag: 'studio-review', label }
				);
				return record.id;
			}, label);
			records.set(label, id);
		},
		/** PixelLab delivers the job; the leading tab reads that at its next check. */
		async finish(label: string) {
			await expect.poll(() => jobs.has(label)).toBe(true);
			finished.add(jobs.get(label)!);
		},
		/** The other tab stops its own job. */
		stop: (label: string) =>
			other.evaluate(async (id) => {
				const path = '/src/lib/pixellab/queue.ts';
				const { queue } = (await import(path)) as typeof import('../../src/lib/pixellab/queue.ts');
				await queue.cancel(id);
			}, records.get(label)!),
		state: (label: string) =>
			page.evaluate(async (id) => {
				const path = '/src/lib/pixellab/queue.ts';
				const { queue } = (await import(path)) as typeof import('../../src/lib/pixellab/queue.ts');
				return queue.snapshot().jobs.find((job) => job.id === id)?.state;
			}, records.get(label)!)
	};
}

/** Opens a window as its menu item does. */
const openSheet = (page: Page, sheet: 'delete' | 'directions' | 'activity', character: string) =>
	page.evaluate(
		async ({ sheet, character }) => {
			const path = '/src/studio/state.svelte.ts';
			const { ui } = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
			if (sheet === 'delete') ui.deleting = character;
			if (sheet === 'directions') ui.directionProject = character;
			ui.sheet = sheet;
		},
		{ sheet, character }
	);

/** How far a window sits from the vertical middle, in pixels. */
const offCenter = (dialog: Locator) =>
	dialog.evaluate((element) => {
		const { top, bottom } = element.getBoundingClientRect();
		return Math.abs(top + bottom - innerHeight) / 2;
	});

test('Move to Trash opens centered and keeps Cancel under the pointer while work in another tab starts and ends', async ({
	page,
	context
}) => {
	const work = await studioBesideWork(page, context);
	const trash = page.getByRole('alertdialog');
	const cancel = trash.locator('.confirm-actions button').first();
	const move = trash.locator('.confirm-actions button').last();
	const reason = trash.locator('.bu-notice');
	for (const { width, height, language } of [
		{ width: 1280, height: 800 },
		{ width: 390, height: 844 },
		{ width: 320, height: 568 },
		{ width: 320, height: 568, language: 'de' as const },
		{ width: 844, height: 390, language: 'en' as const }
	]) {
		await page.setViewportSize({ width, height });
		if (language)
			await page.evaluate(async (language) => {
				const path = '/src/lib/i18n.ts';
				const { selectLanguage } = (await import(path)) as typeof import('../../src/lib/i18n.ts');
				await selectLanguage(language);
			}, language);
		const label = `Winter coat ${width} ${language}`;
		await openSheet(page, 'delete', work.character);
		await expect(move).toBeEnabled();
		const point = await pointOf(cancel),
			name = (await cancel.textContent())!.trim();
		expect(await offCenter(trash)).toBeLessThan(1);
		await page.mouse.move(point.x, point.y);
		await work.start(label);
		await expect(move).toBeDisabled();
		// The reason and what to do about it are in full view, above buttons that did not move.
		await expect(reason).toBeInViewport({ ratio: 1 });
		await expect(trash.locator('.problem-action button')).toBeInViewport({ ratio: 1 });
		expect(await controlAt(page, point)).toBe(name);
		await page.mouse.down();
		await page.mouse.up();
		await expect(page.locator('dialog[open]')).toHaveCount(0);
		// Opened while the work runs, it is held the same way as the work ends.
		await openSheet(page, 'delete', work.character);
		await expect(reason).toBeVisible();
		if (width === 844) {
			// A rotated window is centered again, and held there.
			await page.setViewportSize({ width: height, height: width });
			await expect.poll(() => offCenter(trash)).toBeLessThan(1);
		}
		const blocked = await pointOf(cancel);
		if (width === 1280) await work.finish(label);
		else await work.stop(label);
		await expectAfterPoll(reason).toHaveCount(0);
		await expectAfterPoll(move).toBeEnabled();
		expect(await controlAt(page, blocked)).toBe(name);
		await page.keyboard.press('Escape');
		await expect(trash).toHaveCount(0);
	}
});

test('Delete all local work follows work another tab starts and ends, with its buttons and the focus in place', async ({
	page,
	context
}) => {
	const work = await studioBesideWork(page, context);
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Settings…', exact: true }).click();
	const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
	await settings.getByRole('button', { name: 'Library', exact: true }).click();
	await settings.getByRole('button', { name: 'Delete local work…', exact: true }).click();
	const confirm = page.getByRole('alertdialog', { name: 'Delete all local work?' });
	const cancel = confirm.getByRole('button', { name: 'Cancel', exact: true }),
		backup = confirm.getByRole('button', { name: 'Back up library', exact: true }),
		remove = confirm.getByRole('button', { name: 'Delete all', exact: true });
	const [atCancel, atBackup] = [await pointOf(cancel), await pointOf(backup)];
	await remove.focus();
	await work.start('Winter coat');
	await expect(remove).toBeDisabled();
	await expect(confirm.locator('.bu-notice')).toBeInViewport({ ratio: 1 });
	// The button that was focused can no longer be pressed, so the safe one takes the focus.
	await expect(cancel).toBeFocused();
	expect(await controlAt(page, atCancel)).toBe('Cancel');
	expect(await controlAt(page, atBackup)).toBe('Back up library');
	await work.stop('Winter coat');
	await expect(confirm.locator('.bu-notice')).toHaveCount(0);
	await expect(remove).toBeEnabled();
	expect(await controlAt(page, atCancel)).toBe('Cancel');
	await page.mouse.click(atCancel.x, atCancel.y);
	await expect(confirm).toHaveCount(0);
	await expect(settings).toBeVisible();
});

test('a notice in an open window leaves its other controls in place and ignores a press meant for what it covers', async ({
	page,
	context
}) => {
	const work = await studioBesideWork(page, context);
	const directions = page.getByRole('dialog', { name: 'Directions', exact: true });
	const north = directions.getByRole('button', { name: 'North direction', exact: true });
	const backup = directions.getByRole('button', { name: 'Download backup', exact: true });
	const pending = directions.getByRole('button', { name: 'View pending work' });
	for (const viewport of [
		{ width: 1280, height: 800 },
		{ width: 390, height: 844 }
	]) {
		await page.setViewportSize(viewport);
		const label = `Winter coat ${viewport.width}`;
		await openSheet(page, 'directions', work.character);
		await expect(north).toBeEnabled();
		const [atNorth, atBackup] = [await pointOf(north), await pointOf(backup)];
		await page.mouse.move(atNorth.x, atNorth.y);
		await work.start(label);
		await expect(pending).toBeInViewport({ ratio: 1 });
		const pressed = await north.getAttribute('aria-pressed');
		await page.mouse.down();
		await page.mouse.up();
		await expect(north).not.toHaveAttribute('aria-pressed', pressed!);
		expect(await controlAt(page, atNorth)).toBe('North direction');
		expect(await controlAt(page, atBackup)).toBe('Download backup');
		const atPending = await pointOf(pending);
		await work.stop(label);
		await expect(pending).toHaveCount(0);
		expect(await controlAt(page, atBackup)).toBe('Download backup');
		const arrival = await watchArrival(page, 'View pending work');
		await work.start(`${label} again`);
		expect(await arrival.evaluate(({ answers }) => answers)).toBe(false);
		await expect.poll(() => controlAt(page, atPending)).toContain('View pending work');
		await work.stop(`${label} again`);
		await expect(pending).toHaveCount(0);
		// With the direction back as it was, Escape has nothing to ask about.
		await north.click();
		await page.keyboard.press('Escape');
		await expect(page.locator('dialog[open]')).toHaveCount(0);
	}
});

test('jobs that finish and start in Activity never put another job’s Stop or Cancel under the pointer', async ({
	page,
	context
}) => {
	// An unlisted plan runs three jobs at once, so two of the five wait.
	const work = await studioBesideWork(page, context, 'Unlisted plan');
	for (const label of ['Winter coat', 'Iron helmet', 'Leather boots', 'Red cape', 'Short sword'])
		await work.start(label);
	const activity = page.getByRole('dialog', { name: 'Activity', exact: true });
	const rows = (action: string) =>
		activity.locator('li').filter({ has: page.getByRole('button', { name: action, exact: true }) });
	const desktop = page.viewportSize()!;
	await page.setViewportSize({ width: 320, height: 568 });
	// The first balance arrives while Activity is open, for an account with only credits and for one with a plan.
	for (const [arrived, subscription] of [
		['$4.20 credits left', { status: 'none', plan: null, generations: 0, total: 0 }],
		['100 / 1,000', { status: 'active', plan: 'Unlisted plan', generations: 900, total: 1000 }]
	] as const) {
		let sendBalance!: () => void;
		const asked = new Promise<void>((resolve) => (sendBalance = resolve));
		await context.route('https://api.pixellab.ai/v2/balance', async (route) => {
			await asked;
			await route.fulfill({ json: { credits: { type: 'usd', usd: 4.2 }, subscription } });
		});
		await page.evaluate(async () => {
			const path = '/src/lib/app.svelte.ts';
			const { app, refreshBalance } = (await import(
				path
			)) as typeof import('../../src/lib/app.svelte.ts');
			app.balance = null;
			void refreshBalance();
		});
		await openSheet(page, 'activity', work.character);
		await expect(rows('Stop')).toHaveCount(3);
		await expect(activity.getByText('Checking usage…', { exact: true })).toBeVisible();
		// Stop all stands below the balance, so the height the list keeps cannot hide a balance that got shorter.
		const stop = rows('Stop').getByRole('button').first(),
			stopAll = activity.getByRole('button', { name: 'Stop all', exact: true });
		const atStopAll = await pointOf(stopAll),
			atFirst = await pointOf(stop);
		sendBalance();
		await expect(activity.getByText(arrived, { exact: true })).toBeVisible();
		expect(await pointOf(stopAll)).toEqual(atStopAll);
		expect(await pointOf(stop)).toEqual(atFirst);
		await activity.getByRole('button', { name: 'Close', exact: true }).click();
	}
	await page.setViewportSize(desktop);
	await openSheet(page, 'activity', work.character);
	await expect(rows('Stop')).toHaveCount(3);
	await expect(rows('Cancel')).toHaveCount(2);
	const [first, pointed, last] = await rows('Stop').locator('b').allTextContents();
	const [next, afterNext] = await rows('Cancel').locator('b').allTextContents();
	const atStop = await pointOf(rows('Stop').getByRole('button').nth(1)),
		atCancel = await pointOf(rows('Cancel').getByRole('button').first());
	await page.mouse.move(atStop.x, atStop.y);
	// Two finish above and below the pointer, and both waiting jobs start in their place.
	await work.finish(first);
	await work.finish(last);
	await expectAfterPoll.poll(() => work.state(next)).toBe('running');
	await expectAfterPoll.poll(() => work.state(afterNext)).toBe('running');
	await expectAfterPoll(rows('Cancel')).toHaveCount(0);
	await expectAfterPoll(rows('Stop')).toHaveCount(3);
	// Only the heading moved past the first waiting job: its old Cancel is that job's own Stop or nothing.
	const jobAtCancel = await page.evaluate(
		({ x, y }) =>
			document.elementFromPoint(x, y)?.closest('button')?.closest('li')?.querySelector('b')
				?.textContent,
		atCancel
	);
	expect([next, undefined]).toContain(jobAtCancel);
	await page.mouse.down();
	await page.mouse.up();
	await expect.poll(() => work.state(pointed)).toBe('canceled');
	expect(await work.state(next)).toBe('running');
	expect(await work.state(afterNext)).toBe('running');
	expect(work.stopped).toEqual([work.job(pointed)]);
	// Stop all goes when one job is left: keyboard focus stays in the window, and not on that job's Stop.
	const stopAll = activity.getByRole('button', { name: 'Stop all', exact: true });
	await stopAll.focus();
	await work.finish(next);
	await expectAfterPoll(stopAll).toHaveCount(0);
	await expectAfterPoll(
		activity.getByRole('heading', { name: 'Activity', exact: true })
	).toBeFocused();
});

test('Continue in this tab waits for consent to yield and skips an earlier passive follower', async ({
	page,
	context
}) => {
	const requests: string[] = [];
	await context.addInitScript(() => localStorage.setItem('pixeldoll.agentKey', 'off'));
	await context.route('https://api.pixellab.ai/**', (route) => {
		requests.push(route.request().url());
		return route.abort();
	});
	const passive = await followerTab(page, context);
	const requester = await context.newPage();
	await openStudio(requester, '/');
	const { directions, review } = await openFollowerDirections(page, requester);
	const original = await queueOwner(page);
	const permit = await page.evaluateHandle(() => {
		const { __queue: queue } = window as unknown as {
			__queue: typeof import('../../src/lib/pixellab/queue.ts').queue;
		};
		const canYield = queue.canYield;
		queue.canYield = () => false;
		return () => {
			queue.canYield = canYield;
		};
	});
	const continueHere = directions.getByRole('button', { name: 'Continue in this tab' });
	await continueHere.click();
	await expect(directions).toContainText('Waiting for the other tab to finish its work.');
	await expect(review).toBeDisabled();
	await requester.setViewportSize({ width: 390, height: 844 });
	expect(await queueOwner(requester)).toBe(original);
	await directions.getByRole('button', { name: 'Cancel request' }).click();
	await expect(continueHere).toBeVisible();
	await continueHere.focus();
	await continueHere.press('Enter');
	await permit.evaluate((allow) => allow());
	await expect(review).toBeEnabled();
	await expect(directions.getByRole('heading', { name: 'Directions', exact: true })).toBeFocused();
	const current = await queueOwner(requester);
	expect(current).toBeTruthy();
	expect(current).not.toBe(original);
	await expect(requester.getByRole('alertdialog', { name: /Remove.*direction/ })).toHaveCount(0);
	await passive.getByRole('button', { name: 'More options', exact: true }).click();
	await expect(requester).toHaveTitle('PixelDoll (3)');
	const menu = passive.locator('#experience-options');
	const tabLabel = menu.getByText('Tab · PixelDoll (3)', { exact: true });
	const languageLabel = menu
		.getByRole('button', { name: /^Language/ })
		.getByText('English', { exact: true });
	await expect(tabLabel).toBeVisible();
	const typography = (element: Element) => {
		const { color, fontSize } = getComputedStyle(element);
		return { color, fontSize };
	};
	expect(await tabLabel.evaluate(typography)).toEqual(await languageLabel.evaluate(typography));
	await menu.getByRole('button', { name: /^Activity/ }).click();
	const activity = passive.getByRole('dialog', { name: 'Activity', exact: true });
	await expect(activity.locator('strong').filter({ hasText: /^PixelDoll \(3\)$/ })).toBeVisible();
	expect(requests).toEqual([]);
});

test('Continue in this tab falls back safely if an older queued tab takes ownership', async ({
	page,
	context
}) => {
	await context.addInitScript(() => localStorage.setItem('pixeldoll.agentKey', 'off'));
	await context.route('https://api.pixellab.ai/**', (route) => route.abort());
	await context.route('**/older-queue.html', (route) =>
		route.fulfill({
			contentType: 'text/html',
			body: '<!doctype html><title>Older PixelDoll</title>'
		})
	);
	await openStudio(page, '/');
	const older = await context.newPage();
	await older.goto('/older-queue.html');
	await older.evaluate(() => {
		const id = 'abcdef12-3456-4789-a123-456789abcdef';
		document.title = 'PixelDoll · ABCDEF12';
		void navigator.locks.request('pixeldoll-studio-title:' + id, () => new Promise<void>(() => {}));
		void navigator.locks.request('pixeldoll-queue', () => new Promise<void>(() => {}));
	});
	await expect
		.poll(() =>
			older.evaluate(async () =>
				(await navigator.locks.query()).pending?.some(({ name }) => name === 'pixeldoll-queue')
			)
		)
		.toBe(true);

	const requester = await context.newPage();
	await openStudio(requester, '/');
	const { directions, review } = await openFollowerDirections(page, requester);
	await directions.getByRole('button', { name: 'Continue in this tab' }).click();
	await expect(directions).toContainText('The tab running PixelDoll changed.', { timeout: 12_000 });
	await expect(review).toBeDisabled();
	await expect(directions).not.toContainText('Look for “PixelDoll');
});

test('Stow in two tabs: a stale tab never buys a look again, and one drawn for a changed item waits for a choice', async ({
	page,
	context
}, info) => {
	const drawing = await mockStowDrawing(context);
	// The dev server, so the page can copy the demo through the state module.
	const dev = info.config.projects.find(({ name }) => name === 'browser-selftests')!.use.baseURL!;
	await openStudio(page, dev);
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts';
		await (await import(statePath)).copyDemo();
	});
	const other = await context.newPage();
	await openStudio(other, dev);
	const openLook = async (tab: Page) => {
		const section = (await openItemDetails(tab, 'Steel longsword'))
			.locator('details.window-section')
			.filter({ hasText: 'Stowed look' });
		await section.locator('summary').click();
		return section;
	};
	const here = await openLook(page),
		there = await openLook(other);
	const add = (section: typeof here) => section.getByRole('button', { name: /^Add sheathed look/ });
	await expect(add(there)).toContainText(/~\d+ gens/);

	// Bought and saved here; the other tab still offers it.
	await add(here).click();
	await drawing.finish();
	await expect(here.locator('.facing-strip canvas').first()).toBeVisible();
	await expect(here.getByRole('button', { name: /^Redraw/ })).toBeEnabled();
	await add(there).click();
	await expect(there.locator('.facing-strip canvas').first()).toBeVisible();
	expect(drawing.posts).toHaveLength(1);

	// Removed here while the other tab redraws it: the new look replaces nothing until the user picks it.
	drawing.drawn = false;
	drawing.polls = 0;
	await there.getByRole('button', { name: /^Redraw/ }).click();
	await expect.poll(() => drawing.polls).toBeGreaterThan(0);
	await here.getByRole('button', { name: 'Remove', exact: true }).click();
	await expect(add(here)).toBeVisible();
	await drawing.finish();
	const use = there.getByRole('button', { name: 'Use new drawing', exact: true });
	await expect(use).toBeVisible();
	await expect(there.getByRole('button', { name: 'Keep mine', exact: true })).toBeVisible();
	await expect(there.getByRole('button', { name: /^(Add|Redraw)/ })).toHaveCount(0);
	await expect(there.locator('.facing-strip canvas')).toHaveCount(0);
	await info.attach('stow-choice', { body: await other.screenshot(), contentType: 'image/png' });
	await other.setViewportSize({ width: 390, height: 844 });
	await use.scrollIntoViewIfNeeded();
	await info.attach('stow-choice-phone', {
		body: await other.screenshot(),
		contentType: 'image/png'
	});
	// The first tab cannot buy another one either.
	await add(here).click();
	await expect(here.getByRole('button', { name: 'Use new drawing', exact: true })).toBeVisible();
	// Cleaning up finished work, in the tab that owns the queue, keeps what the waiting drawing is saved from and removes
	// the first one's record.
	const cleaned = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			queuePath = '/src/lib/pixellab/queue.ts';
		const { queue } = await import(queuePath);
		return { role: queue.role, ...(await (await import(statePath)).cleanUp(0, true)) };
	});
	expect(cleaned).toMatchObject({ role: 'leader', jobs: 1 });
	// The look and the end of its waiting drawing are stored together: when the second cannot be, neither is, so a look
	// removed later can never come back from a drawing left waiting.
	await other.evaluate(() => {
		const { put } = IDBObjectStore.prototype;
		IDBObjectStore.prototype.put = function (value: unknown, key) {
			if (key !== 'studio-stow') return put.call(this, value, key);
			IDBObjectStore.prototype.put = put;
			throw new Error('Injected save failure');
		};
	});
	await use.click();
	await expect(other.getByText('Injected save failure')).toBeVisible();
	await expect(use).toBeEnabled();
	await expect(there.locator('.facing-strip canvas')).toHaveCount(0);
	// The saved character cannot be read again right after the save: that is said, and the drawing still counts as saved.
	await other.evaluate(() => {
		const { get, put } = IDBObjectStore.prototype;
		let saved: IDBValidKey | undefined;
		IDBObjectStore.prototype.put = function (value: unknown, key) {
			if (this.name === 'projects' && (value as { manifest?: unknown })?.manifest) saved = key;
			return put.call(this, value, key);
		};
		IDBObjectStore.prototype.get = function (key) {
			if (this.name === 'projects' && key === saved && this.transaction.mode === 'readonly')
				throw new Error('Injected read failure');
			return get.call(this, key);
		};
	});
	await use.click();
	await expect(other.getByText('Injected read failure')).toBeVisible();
	await expect(use).toHaveCount(0);
	// Settled there, so giving it up here changes nothing, and shows the look saved there.
	await here.getByRole('button', { name: 'Keep mine', exact: true }).click();
	await expect(page.getByText('This drawing is no longer waiting to be saved.')).toBeVisible();
	await expect(here.locator('.facing-strip canvas').first()).toBeVisible();
	expect(drawing.posts).toHaveLength(2);
	await other.reload();
	await expect((await openLook(other)).locator('.facing-strip canvas').first()).toBeVisible();
});
