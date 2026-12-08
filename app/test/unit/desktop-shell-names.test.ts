// The website owns every tool, so an installed Desktop shell must not need an update when a tool is added, renamed or
// removed. Two names are the exception: the shell's fixed texts (the instructions pointer it serves before Studio has
// registered, and its bridge errors) send an AI app to them. This test keeps the site from renaming those two and keeps
// any other tool name out of the shell's sources.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, vi } from 'vitest';
import catalog from '../../src/studio/automation/catalog.json';
import { TOOL_PROFILES } from '../../src/studio/automation/profiles.ts';
import { listTools } from '../../src/studio/automation/toolCatalog.ts';

vi.mock('../../src/desktop/artifactSaveSupport.ts', () => ({ supportsArtifactSave: () => true }));

/** The tools the shell's own texts name. Renaming one needs a new Desktop release first. */
const FROZEN = ['get_activity', 'pixeldoll_overview'];

const desktop = fileURLToPath(new URL('../../../desktop/', import.meta.url));

function rustSources(directory: string): string[] {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) return rustSources(path);
		// `tests.rs` is a unit-test module in its own file (`#[cfg(test)] mod tests;`).
		return entry.name.endsWith('.rs') && entry.name !== 'tests.rs' ? [path] : [];
	});
}

/** Rust source without its unit-test modules. rustfmt closes a top-level module with a brace in the first column, so
 *  the code after a test module is still read. */
export function withoutTests(text: string) {
	for (;;) {
		const start = text.indexOf('#[cfg(test)]\nmod ');
		if (start === -1) return text;
		const end = text.indexOf('\n}\n', start);
		// A test module that never closes would hide the rest of the file: fail instead of passing blind.
		if (end === -1) throw new Error('unclosed test module');
		text = text.slice(0, start) + text.slice(end + 3);
	}
}

/** A source file's code outside its unit tests and comments. */
function production(path: string) {
	return withoutTests(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'))
		.split('\n')
		.filter((line) => !line.trim().startsWith('//'))
		.join('\n');
}

test('the shell names only the two tools its fixed texts point to', () => {
	const sources = ['mcp/src', 'src-tauri/src', 'registration/src'].flatMap((directory) =>
		rustSources(join(desktop, directory))
	);
	expect(sources.length).toBeGreaterThan(10);
	const named = new Set<string>();
	for (const path of sources) {
		const code = production(path);
		for (const { name } of catalog)
			if (new RegExp(`(?<![A-Za-z0-9_])${name}(?![A-Za-z0-9_])`).test(code)) named.add(name);
	}
	expect([...named].sort()).toEqual(FROZEN);
});

test('code after a unit-test module is still checked', () => {
	const source = [
		'fn before() {}',
		'#[cfg(test)]',
		'mod tests {',
		'    fn create_item() {',
		'    }',
		'}',
		'fn after() { set_outfit(); }',
		'#[cfg(test)]',
		'mod more {',
		'}',
		'fn last() {}',
		''
	].join('\n');
	expect(withoutTests(source)).toBe('fn before() {}\nfn after() { set_outfit(); }\nfn last() {}\n');
	expect(() => withoutTests('#[cfg(test)]\nmod tests {\n    fn open() {')).toThrow();
});

test('every profile lists the two tools the shell points to', () => {
	const tools = listTools('desktop') as {
		name: string;
		annotations: { desktop?: { list?: string | readonly string[] } };
	}[];
	for (const profile of TOOL_PROFILES) {
		const listed = tools
			.filter(({ annotations }) => {
				const list = annotations.desktop?.list ?? 'full';
				const names = typeof list === 'string' ? [list] : list;
				return names.includes(profile) || names.includes('both');
			})
			.map(({ name }) => name);
		expect(listed, profile).toEqual(expect.arrayContaining(FROZEN));
	}
});
