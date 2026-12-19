import { readFileSync, writeFileSync } from 'node:fs';

const page = new URL('../../docs/mcp-tools.html', import.meta.url);
const catalog = JSON.parse(
	readFileSync(new URL('../src/studio/automation/catalog.json', import.meta.url), 'utf8')
);
const tools = new Map(catalog.map((tool) => [tool.name, tool]));
const routing = readFileSync(
	new URL('../src/studio/automation/toolCatalog.ts', import.meta.url),
	'utf8'
);
const aliasBody = /export const ALIASES:.*?new Map\(\[([\s\S]*?)\n\]\)/.exec(routing)?.[1];
if (!aliasBody) throw new Error('Cannot read the tool aliases from toolCatalog.ts.');
const aliases = new Set(
	[...aliasBody.matchAll(/\['([^']+)', '[^']+'\]/g)].map((match) => match[1])
);
const disclosureIcon =
	'<svg class="icon " viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>';
const escape = (value) =>
	String(value).replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
	);

function typeLabel(schema) {
	if (schema.enum) return schema.enum.join(' | ');
	if (schema.type === 'array') return `list of ${typeLabel(schema.items ?? {})}`;
	return schema.type ?? 'value';
}

function parameters(schema) {
	const fields = Object.entries(schema.properties ?? {});
	if (!fields.length) return '';
	const required = new Set(schema.required ?? []);
	const count = `${fields.length}${required.size ? `, ${required.size} required` : ''}`;
	const entries = fields.map(([name, property]) => {
		const nested = Object.keys(property.properties ?? {});
		const description = [property.description, nested.length && `Fields: ${nested.join(', ')}.`]
			.filter(Boolean)
			.join(' ');
		return `<div class="param"><dt><code>${escape(name)}</code>${required.has(name) ? '<span class="req">required</span>' : ''}<span class="type">${escape(typeLabel(property))}</span></dt><dd>${escape(description)}</dd></div>`;
	});
	return `<details class="params"><summary>${disclosureIcon}<span>Parameters</span><span class="count">${count}</span></summary><dl>${entries.join('')}</dl></details>`;
}

// Keep the reference's groupings and badges and update the contract shown in each listed card.
const source = readFileSync(page, 'utf8').replace(/\r\n/g, '\n');
const used = new Set();
const output = source.replace(
	/<article class="tool" id="([^\"]+)" data-flags="([^\"]*)" data-search="[^\"]*">\n([\s\S]*?)<\/article>/g,
	(_entry, name, flags, body) => {
		const tool = tools.get(name);
		if (!tool || aliases.has(name) || used.has(name))
			throw new Error(`Unexpected tool card: ${name}`);
		used.add(name);
		const header = /<header>[\s\S]*?<\/header>/.exec(body)?.[0];
		if (!header) throw new Error(`Missing tool card header: ${name}`);
		const search = [
			name,
			tool.title,
			tool.description,
			...Object.keys(tool.inputSchema.properties ?? {}),
			flags
		]
			.join(' ')
			.toLowerCase();
		return `<article class="tool" id="${name}" data-flags="${flags}" data-search="${escape(search)}">\n${header}\n<p class="line">${escape(tool.description)}</p>${parameters(tool.inputSchema)}</article>`;
	}
);
const missing = catalog.filter(({ name }) => !aliases.has(name) && !used.has(name));
if (missing.length)
	throw new Error(`Add reference cards for ${missing.map(({ name }) => name).join(', ')}.`);

if (process.argv.includes('--check')) {
	if (source !== output)
		throw new Error('Run node scripts/sync-mcp-reference.mjs to update the reference.');
} else {
	writeFileSync(page, output);
}
