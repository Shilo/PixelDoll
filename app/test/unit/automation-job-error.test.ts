import { expect, test } from 'vitest';
import { jobError } from '../../src/studio/automation/jobError.ts';

test('quality and input failures say what an agent does next without a paid retry', () => {
	const quality = jobError(new Error('No usable frames after quality checks'));
	expect(quality).toMatch(/^quality: .*Show the user what was made.*ask before any new paid try/);
	expect(jobError(new Error('422 Unprocessable'))).toMatch(/^input: .*free dry run/);
	// Only reconnecting stays a Studio step.
	expect(jobError(new Error('401 unauthorized'))).toContain('reconnect PixelLab in the Studio');
});
