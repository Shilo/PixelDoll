import { expect, test } from 'vitest';
import { jobError } from '../../src/studio/automation/jobError.ts';
import type { Message } from '../../src/lib/message.ts';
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
		/^frame: Failing step motion\. The motion does not fit the 64 px frame\..*review_stopped_move.*add_move/
	);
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
		'generation: Failing step /animate-with-skeleton. See PixelDoll Activity for details before starting work again.'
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
