import { expect, test } from 'vitest';
import { message } from '../../src/lib/message.ts';
import { FINDING_JOINTS, jobTitle, nameActivityScope } from '../../src/studio/create.ts';

test('a joint check in Activity names the move its flow works on', () => {
	nameActivityScope('move:joint-title', 'Hurt · Steel sword');
	expect(
		jobTitle(FINDING_JOINTS as Exclude<typeof FINDING_JOINTS, string>, 'move:joint-title')
	).toEqual(message('activity.findingJointsFor', { name: 'Hurt · Steel sword' }));
	// A check outside a named flow keeps its plain title; other titles never change.
	expect(jobTitle(FINDING_JOINTS as Exclude<typeof FINDING_JOINTS, string>, 'other')).toEqual(
		message('activity.findingJoints')
	);
	const other = { text: 'x', title: message('activity.findingJoints') };
	expect(jobTitle(other, 'move:joint-title')).toBe(other.title);
});
