import type { Changes } from './changes.ts';
import type { Notes } from './notes.ts';

const kindLabels = { new: 'New', improved: 'Improved', fixed: 'Fixed' };
const escape = (text: string) =>
	text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replace(/[\\`*_{}\[\]#|~]/g, '\\$&');

// GitHub caps a release body at 125,000 characters.
const LIMIT = 125_000;

export function releaseMarkdown(
	version: string,
	date: string,
	notes: Notes,
	changes: Changes,
	repository: string,
	bannerUrl: string,
	compareUrl: string
) {
	// The release title already carries the headline ("PixelDoll <version>: <headline>"), so the body starts below it.
	const day = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
		dateStyle: 'long',
		timeZone: 'UTC'
	});
	// GitHub readers may not know where the app lives; it always opens the current version, so the link names no version.
	// Only the latest release is sure to have the current desktop installers (attach-desktop.yml), so every post links there.
	const guide = `https://github.com/${repository}/blob/main/docs/user-guide.md#install-pixeldoll-desktop`;
	const parts = [
		`${day} · v${version} · [Open PixelDoll](https://pixeldoll.app/)`,
		`**Desktop app** for Windows, Mac and Linux: download it under Assets on the [latest release](https://github.com/${repository}/releases/latest) · [Install guide](${guide})`,
		`![](${bannerUrl})`,
		escape(notes.intro)
	];
	for (const { title, text } of notes.highlights)
		parts.push(`## ${escape(title)}\n\n${escape(text)}`);
	if (notes.fixes.length)
		parts.push(['## Fixed', '', ...notes.fixes.map(({ text }) => `- ${escape(text)}`)].join('\n'));
	const head = parts.join('\n\n');

	const render = (limit: number) => {
		let left = limit;
		const groups = changes.groups.flatMap(({ kind, items }) => {
			const shown = items.slice(0, Math.max(0, left));
			left -= shown.length;
			if (!shown.length) return [];
			const lines = shown.map(
				({ sha, text }) => `- [${escape(text)}](https://github.com/${repository}/commit/${sha})`
			);
			return [[`### ${kindLabels[kind]}`, '', ...lines].join('\n')];
		});
		if (!changes.total)
			return `${head}
`;
		// The app links the same range between the two release tags (ReleaseArticle.svelte).
		groups.push(
			limit < changes.total
				? `[See all ${changes.total} changes](${compareUrl})`
				: `[See the full diff on GitHub](${compareUrl})`
		);
		const all = [
			`<details><summary>All changes (${changes.total})</summary>`,
			...groups,
			'</details>'
		].join('\n\n');
		return `${head}\n\n${all}\n`;
	};

	// A very long list is shortened and links to the full comparison, so a release can always publish.
	let limit = changes.total;
	let body = render(limit);
	while (body.length >= LIMIT && limit > 0) {
		limit = Math.floor(limit * 0.9);
		body = render(limit);
	}
	if (body.length >= LIMIT)
		throw new Error(`GitHub release body exceeds the size limit (${body.length} characters)`);
	return body;
}
