import { describe, expect, it } from 'vitest';
import { foldersOverlap, parseTeamFolder } from '../../../src/lib/sync/team-folder.ts';

describe('team library folder', () => {
	it('normalizes slashes and refuses paths a library may not use', () => {
		expect(parseTeamFolder(' pixeldoll-sync/ ')).toBe('pixeldoll-sync');
		expect(parseTeamFolder('/art/Team_1.v2/')).toBe('art/Team_1.v2');
		for (const invalid of ['', '/', 'a//b', '../x', 'a/./b', 'x/.git', '.github/x', 'a b', 'a\b'])
			expect(parseTeamFolder(invalid), invalid).toBeUndefined();
	});

	it('treats the same folder, a parent and a child as overlapping', () => {
		expect(foldersOverlap('art/team', 'Art/Team')).toBe(true);
		expect(foldersOverlap('art', 'art/team')).toBe(true);
		expect(foldersOverlap('art/team/hero', 'art/team')).toBe(true);
		expect(foldersOverlap('art/teammates', 'art/team')).toBe(false);
	});
});
