import { expect, test } from 'vitest';
import { jobError } from '../../src/studio/automation/jobError.ts';
import { LocalizedError, message, type Message } from '../../src/lib/message.ts';
import { PaidStepError } from '../../src/lib/pixellab/paid-results.ts';

test('quality and input failures say what an agent does next without a paid retry', () => {
	const quality = jobError(new Error('No usable frames after quality checks'));
	expect(quality).toMatch(/^quality: .*Show the user what was made.*ask before any new paid try/);
	expect(jobError(new Error('422 Unprocessable'))).toMatch(/^input: .*free dry run/);
	// Only reconnecting stays a Studio step.
	expect(jobError(new Error('401 unauthorized'))).toContain('reconnect PixelLab in the Studio');
});

test('local frame, joint and character-change failures name their step and the tool that recovers them', () => {
	const overflow = new PaidStepError(
		'slash south (motion): the motion does not fit the 64 px frame. Its frames were kept for review; nothing was saved.',
		'create.errors.motionExceedsPxFrame',
		{ move: 'slash', direction: 'south', size: 64 },
		{ step: 'motion', failure: 'overflow', recordId: 'r1' }
	);
	expect(jobError(overflow)).toMatch(
		/^frame: Failing step motion\. The motion does not fit the 64 px frame\..*review_paid_attempt.*make_frame_room.*model v3/
	);
	expect(jobError(overflow)).not.toContain('in Studio');
	// A skeleton render that overflows is not a motion-source problem, so another model is not offered.
	const render = new PaidStepError('x', 'create.errors.animationExceedsPxFrame', undefined, {
		step: 'render',
		failure: 'overflow',
		recordId: 'r2'
	});
	expect(jobError(render)).toMatch(/make_frame_room/);
	expect(jobError(render)).not.toContain('model v3');
	const view = new PaidStepError('x', 'create.errors.viewDoesFitPx', undefined, {
		step: 'draw',
		failure: 'overflow',
		recordId: 'r3'
	});
	expect(jobError(view)).toMatch(/create_character .*bodySize/);
	// A persisted draft error is a message, not an Error: its English template still decides the class.
	expect(
		jobError({ key: 'create.errors.motionExceedsPxFrame', vars: { size: 80 } } as Message)
	).toMatch(/^frame: The motion does not fit the 80 px frame/);
	expect(
		jobError(
			'south: the original motion has no valid completed joint checks for every frame. No request was made.',
			'/estimate-skeleton'
		)
	).toMatch(
		/^joints: Failing step \/estimate-skeleton\. Joint checks did not finish.*get_activity/
	);
	expect(
		jobError(new Error('This character changed in another tab while the move was generating.'))
	).toMatch(/^changed: .*inspect_character.*dryRun/);
	expect(jobError(new Error('mystery'), '/animate-with-skeleton')).toBe(
		'generation: Failing step /animate-with-skeleton. Call get_activity for details before starting work again.'
	);
});

test('a PixelLab failure names its step, status and the gap-only retry, without provider text', () => {
	const http = jobError(
		'POST /animate-with-skeleton-v3 -> 502: upstream sk-secret https://x',
		'/animate-with-skeleton-v3'
	);
	expect(http).toMatch(
		/^provider: Failing step \/animate-with-skeleton-v3\. PixelLab failed the request \(HTTP 502\)\..*dryRun.*only what is still missing/
	);
	expect(http).not.toMatch(/secret|https|upstream/);
	expect(jobError('internal error (PixelLab code 7)')).toMatch(
		/^provider: PixelLab reported the job failed \(code 7\)/
	);
	// Code 5000 is a refusal only in PixelLab's policy wording; a load failure keeps the gap-only retry (issue 25).
	expect(jobError('Generation failed because it is against policy. (PixelLab code 5000)')).toMatch(
		/^policy: .*try the same work again first/
	);
	expect(jobError('Generation failed due to heavy load. (PixelLab code 5000)')).toMatch(
		/^provider: PixelLab reported the job failed \(code 5000\)/
	);
	expect(jobError('job not found (auto-deleted before results were saved)')).toMatch(
		/^provider: .*may have been charged/
	);
});

test('provider text and unsafe step names never reach the agent', () => {
	const leaked = jobError(
		new Error('joint checks failed: https://api.pixellab.ai/v2/x?token=sk-secret body={"a":1}'),
		'/x?token=sk-secret'
	);
	expect(leaked).toMatch(/^joints: Joint checks/);
	expect(leaked).not.toMatch(/secret|https|body=/);
});

test('a Cancel at the storage warning tells an AI app the user declined, thrown or stored', () => {
	const refused = new LocalizedError(
		'Not sent. Set up Cloud Sync or back up your library first.',
		'storageRisk.canceled'
	);
	expect(jobError(refused)).toMatch(/^declined: .*Do not try again unless the user asks/);
	expect(jobError(message('storageRisk.canceled'))).toMatch(/^declined: /);
});
