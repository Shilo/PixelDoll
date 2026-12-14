import { describe, expect, test } from 'vitest';
import { ApiError } from '../../src/lib/pixellab/client.ts';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import { message } from '../../src/lib/message.ts';
import { englishMessage } from '../../src/lib/report/english.ts';
import { PaidStepError, RequestStoppedError } from '../../src/lib/pixellab/paid-results.ts';
import {
	errorRecordId,
	fullErrorText,
	privateDetails,
	promptText,
	settingsText,
	type PrivateDetail
} from '../../src/lib/report/private.ts';
import {
	buildReport,
	MAX_URL_LENGTH,
	reportText,
	reportUrl,
	scrubShared,
	type Problem,
	type ReportEnvironment
} from '../../src/lib/report/report.ts';
import type { TrailEntry } from '../../src/lib/report/trail.ts';

const env: ReportEnvironment = {
	version: '1.2.34',
	commit: 'abc1234',
	channel: 'stable',
	userAgent:
		'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
	locale: 'en',
	coarsePointer: false,
	screenWidth: 1920,
	screenHeight: 1080,
	viewportWidth: 1440,
	viewportHeight: 900
};
const KEY = 'pl-7f3c2b91-4e5d-4a8b-9c1d-2e3f4a5b6c7d';
const context = { env, english: englishMessage, now: 100_000, keys: [KEY] };

const job = {
	params: {
		description: 'Mullet Hair',
		image_size: { width: 128, height: 128 },
		frames: [{ $blob: 'aaa' }, { $blob: 'bbb' }, { $blob: 'aaa' }],
		directions: [{ action_description: 'walk "south"' }],
		seed: 42,
		api_key: KEY,
		notes: 'x'.repeat(500)
	},
	inputs: ['aaa', 'bbb', 'aaa'],
	error: 'Generation failed because it is against policy. Try a different description.',
	jobs: [{ error: 'Generation failed because it is against policy. Try a different description.' }]
} as unknown as JobRec;

const trail = (count: number): TrailEntry[] =>
	Array.from({ length: count }, (_, i) => ({
		at: 90_000 - i * 1000,
		event: { kind: 'press', area: 'Studio', control: `menu.item${i}` }
	})) as unknown as TrailEntry[];

describe('private details', () => {
	test('a problem without an error or request offers nothing', () => {
		expect(privateDetails({})).toEqual([]);
		expect(privateDetails({ error: { key: 'report.unexpected' } })).toEqual([]);
	});

	test('a PixelLab request offers its prompt, settings, full error and images, in that order', () => {
		const details = privateDetails({ job });
		expect(details.map((detail) => detail.id)).toEqual(['prompt', 'settings', 'error', 'images']);
		expect(details.find((detail) => detail.id === 'images')!.images).toEqual(['aaa', 'bbb']);
	});

	test('the prompt lists every written field by its path', () => {
		expect(promptText(job.params)).toBe(
			'description: Mullet Hair\ndirections[0].action_description: walk "south"'
		);
		expect(promptText({ seed: 1, image: { $blob: 'aaa' } })).toBeUndefined();
	});

	test('settings leave out written fields, secrets and long strings, and number the images', () => {
		const settings = settingsText(job.params, ['aaa', 'bbb']);
		expect(JSON.parse(settings!)).toEqual({
			image_size: { width: 128, height: 128 },
			frames: ['[image 1]', '[image 2]', '[image 1]'],
			directions: [{}],
			seed: 42,
			notes: '[500 characters]'
		});
		expect(settings).not.toContain(KEY);
		expect(settings).not.toContain('Mullet');
	});

	test('the full error follows causes and keeps each distinct line once', () => {
		const cause = new TypeError('Failed to fetch');
		const error = new Error('Could not save "Knight"', { cause });
		expect(fullErrorText({ error })).toBe('Could not save "Knight"\nTypeError: Failed to fetch');
		expect(fullErrorText({ job })).toBe(job.error);
		expect(
			fullErrorText({ error: new ApiError(422, 'invalid', 'POST /edit -> 422: bad size') })
		).toBe('POST /edit -> 422: bad size');
	});

	test('an error that names a stored request, directly or as a cause, gives its record', () => {
		const stopped = new RequestStoppedError('Stopped', 'activity.state.failed', undefined, 'rec-1');
		expect(errorRecordId(stopped)).toBe('rec-1');
		expect(errorRecordId(new Error('Could not finish', { cause: stopped }))).toBe('rec-1');
		const step = new PaidStepError('Rejected', 'activity.state.failed', undefined, {
			recordId: 'rec-2'
		} as never);
		expect(errorRecordId(step)).toBe('rec-2');
		expect(errorRecordId(new Error('plain'))).toBeUndefined();
		expect(errorRecordId('text')).toBeUndefined();
	});

	test('a job error the request error already holds is not repeated, but a short distinct one stays', () => {
		expect(
			fullErrorText({
				error: new Error('timeout'),
				job: {
					error: 'Job a failed: timeout | Job b failed: 422',
					jobs: [{ error: 'Job b failed: 422' }]
				}
			} as never)
		).toBe('timeout\nJob a failed: timeout | Job b failed: 422');
	});

	test('an error whose words the report already shows is not offered again', () => {
		expect(privateDetails({ error: 'Could not save.' }, 'Could not save.')).toEqual([]);
		expect(privateDetails({ error: 'Could not save: disk full' }, 'Could not save.')).toEqual([
			{ id: 'error', text: 'Could not save: disk full' }
		]);
	});
});

describe('shared details in the report', () => {
	const problem: Problem = {
		area: 'Item generation',
		message: message('genCard.declined'),
		job,
		trail: trail(4),
		failedAt: 95_000
	};
	const picked = (ids: string[]) =>
		privateDetails({ job }).filter((detail) => ids.includes(detail.id));

	test('nothing ticked leaves the report exactly as before', () => {
		const { job: _job, ...withoutJob } = problem;
		expect(buildReport(problem, context, [])).toEqual(buildReport(withoutJob, context));
		expect(buildReport(problem, context)).toEqual(buildReport(withoutJob, context));
		expect(reportText(buildReport(problem, context))).not.toContain('Mullet');
	});

	test('ticked details keep their words and sit between the facts and the recent actions', () => {
		const details = buildReport(problem, context, picked(['prompt', 'error', 'images'])).details;
		expect(details).toContain(
			[
				'Added by the reporter:',
				'Prompt sent to PixelLab:',
				'  description: Mullet Hair',
				'  directions[0].action_description: walk "south"',
				'Full error text:',
				`  ${job.error}`,
				'Images sent to PixelLab: 2 (the reporter attaches them to this issue)'
			].join('\n')
		);
		expect(details.indexOf('Added by the reporter:')).toBeLessThan(
			details.indexOf('Recent actions')
		);
		expect(details.indexOf('Message key: genCard.declined')).toBeLessThan(
			details.indexOf('Added by the reporter:')
		);
	});

	test('the key is removed in every spelling, along with tokens and inline data', () => {
		const leaky: PrivateDetail[] = [
			{
				id: 'error',
				text: `key ${KEY} json ${JSON.stringify(KEY)} url ${encodeURIComponent(KEY)} Authorization: Bearer abc.def.ghi password=hunter2 data:image/png;base64,iVBORw0KGgo eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2ln \u202Ehidden`
			}
		];
		const report = buildReport(problem, context, leaky);
		const all = reportText(report) + reportUrl(report);
		for (const leaked of [
			KEY,
			encodeURIComponent(KEY),
			'abc.def.ghi',
			'hunter2',
			'iVBORw0KGgo',
			'eyJhbGci',
			'\u202E'
		])
			expect(all).not.toContain(leaked);
		expect(report.details).toContain('[PixelLab key]');
	});

	test('a hidden character placed inside the key cannot split it past the match', () => {
		const split = `${KEY.slice(0, 10)}\u200b${KEY.slice(10)}`;
		expect(scrubShared(`key ${split}`, [KEY])).toBe('key [PixelLab key]');
	});

	test('a cut through an emoji never leaves half of it, so the link can always be built', () => {
		const report = buildReport(problem, context, [
			{ id: 'prompt', text: 'a' + '🔥'.repeat(700) },
			{ id: 'error', text: 'b' + '🔥'.repeat(3000) }
		]);
		expect(() => reportUrl(report)).not.toThrow();
		expect(reportUrl(report).length).toBeLessThanOrEqual(MAX_URL_LENGTH);
		expect(report.details).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
	});

	test('scrubShared keeps quotes, IDs and paths the person chose to share', () => {
		const text = 'Could not open "Knight" 3f2504e0-4f89-11d3-9a0c-0305e82c3301 at C:\\Art\\a.png';
		expect(scrubShared(text)).toBe(text);
	});

	test('a URL that must shrink drops the recent actions before the shared details', () => {
		const long: Problem = { ...problem, trail: trail(40) };
		// Each of these characters takes nine in the URL, so the trail cannot all fit beside it.
		const prompt: PrivateDetail = {
			id: 'prompt',
			text: '- starts like a trail line\n' + '字'.repeat(600)
		};
		const report = buildReport(long, context, [prompt]);
		expect(reportUrl(report).length).toBeLessThanOrEqual(MAX_URL_LENGTH);
		expect(report.details).toContain('  - starts like a trail line');
		const entries = (details: string) =>
			details.split('\n').filter((line) => line.startsWith('- ')).length;
		expect(entries(report.details)).toBeLessThan(entries(buildReport(long, context).details));
		expect(new URL(reportUrl(report)).searchParams.get('details')).toBe(report.details);
	});

	test('a long shared detail is cut to its own limit and the whole URL still fits', () => {
		const report = buildReport(problem, context, [
			{ id: 'settings', text: '字'.repeat(5000) },
			{ id: 'error', text: 'é'.repeat(5000) }
		]);
		expect(reportUrl(report).length).toBeLessThanOrEqual(MAX_URL_LENGTH);
		expect(report.details).toContain('Added by the reporter:');
	});
});
