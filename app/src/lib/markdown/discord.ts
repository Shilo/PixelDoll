// Markdown limited to what Discord renders: headings up to ###, -# subtext, bold and nested bullet lists. Discord shows
// tables, rules and deeper headings as raw symbols, so they are not offered. Every string is plain text and is escaped;
// structure comes only from the block and inline shapes below.

/** Plain text, bold text, or a run of them. */
export type Inline = string | { bold: Inline } | readonly Inline[];
export type ListItem = Inline | { text: Inline; items: readonly ListItem[] };
export type Block =
	| { heading: Inline; level?: 1 | 2 | 3 }
	| { paragraph: Inline }
	/** Small muted text under a line. */
	| { subtext: Inline }
	| { list: readonly ListItem[] };

/** Discord reads a backslash before any punctuation as a literal character. Escaping the brackets is enough to stop a
 *  masked link, so parentheses stay readable; mentions and emoji codes lose their meaning too. */
const INLINE = /[\\*_~`|[\]<>@:#]/g;
/** Only special at the start of a line, where they open a heading, list, quote or subtext. */
const LINE_START = /^([-+>]|\d+\.)/;

/** Line breaks would end a list item or heading, so they become spaces. */
const fragment = (text: string) => text.replace(/\s+/g, ' ').replace(INLINE, '\\$&');
const lineStart = (text: string) =>
	text.replace(LINE_START, (mark) =>
		mark.endsWith('.') ? `${mark.slice(0, -1)}\\.` : `\\${mark}`
	);

/** Plain text as one line Discord shows exactly as written. */
export function escapeDiscord(text: string): string {
	return lineStart(fragment(text).trim());
}

function inline(value: Inline): string {
	if (typeof value === 'string') return fragment(value);
	if ('bold' in value) {
		const text = inline(value.bold).trim();
		return text ? `**${text}**` : '';
	}
	return (value as readonly Inline[]).map(inline).join('');
}
const line = (value: Inline) => lineStart(inline(value).trim());

/** Two spaces per level nest a list in Discord. */
function listLines(items: readonly ListItem[], depth: number): string[] {
	return items.flatMap((item) => {
		const nested = typeof item === 'object' && 'items' in item;
		const text = line(nested ? item.text : item);
		return [`${'  '.repeat(depth)}- ${text}`, ...(nested ? listLines(item.items, depth + 1) : [])];
	});
}

/** One message: blocks on their own lines, with a blank line before each heading after the first block. */
export function discordMarkdown(blocks: readonly Block[]): string {
	const lines: string[] = [];
	for (const block of blocks) {
		if ('list' in block) {
			if (block.list.length) lines.push(...listLines(block.list, 0));
			continue;
		}
		if ('heading' in block) {
			if (lines.length) lines.push('');
			lines.push(`${'#'.repeat(block.level ?? 2)} ${line(block.heading)}`);
			continue;
		}
		const text = line('subtext' in block ? block.subtext : block.paragraph);
		if (text) lines.push('subtext' in block ? `-# ${text}` : text);
	}
	return lines.join('\n');
}
