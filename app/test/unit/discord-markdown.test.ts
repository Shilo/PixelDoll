import { expect, test } from 'vitest';
import { discordMarkdown, escapeDiscord } from '../../src/lib/markdown/discord.ts';

test('escapes text so names and labels never turn into Discord formatting, mentions or links', () => {
	expect(escapeDiscord('**Hero** _x_ ~y~ `z` ||s|| [a](b) <@1> @everyone :sword:')).toBe(
		'\\*\\*Hero\\*\\* \\_x\\_ \\~y\\~ \\`z\\` \\|\\|s\\|\\| \\[a\\](b) \\<\\@1\\> \\@everyone \\:sword\\:'
	);
	expect(escapeDiscord('north-west')).toBe('north-west');
	expect(escapeDiscord('- not a list')).toBe('\\- not a list');
	expect(escapeDiscord('> not a quote')).toBe('\\> not a quote');
	expect(escapeDiscord('# not a heading')).toBe('\\# not a heading');
	expect(escapeDiscord('12. not ordered')).toBe('12\\. not ordered');
	expect(escapeDiscord(' two\nlines ')).toBe('two lines');
	expect(escapeDiscord('back\\slash')).toBe('back\\\\slash');
});

test('writes headings, subtext, bold and nested lists, dropping empty parts', () => {
	expect(
		discordMarkdown([
			{ heading: 'Cost estimate · Hero*' },
			{ paragraph: [{ bold: '$1.00' }, ' · 10 gens'] },
			{ subtext: 'Projected total' },
			{ paragraph: '' },
			{ list: [] },
			{ heading: 'Details', level: 3 },
			{
				list: [
					'Character artwork',
					{ text: ['Moves · ', { bold: '$2' }], items: ['Walk', { text: 'Run', items: ['- 8'] }] }
				]
			}
		])
	).toBe(
		[
			'## Cost estimate · Hero\\*',
			'**$1.00** · 10 gens',
			'-# Projected total',
			'',
			'### Details',
			'- Character artwork',
			'- Moves · **$2**',
			'  - Walk',
			'  - Run',
			'    - \\- 8'
		].join('\n')
	);
});
