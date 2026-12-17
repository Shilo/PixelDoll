// Writes src-tauri/THIRD-PARTY-NOTICES-RUST.txt: the licenses of the Rust crates in the shell and its companion on every
// desktop target. Every installer carries it beside LICENSE.txt. Run `npm run notices` after a Cargo.lock change; the
// desktop workflow runs it with --check.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = fileURLToPath(new URL('../', import.meta.url));
const output = join(desktop, 'src-tauri/THIRD-PARTY-NOTICES-RUST.txt');
const TARGETS = ['x86_64-pc-windows-msvc', 'aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-unknown-linux-gnu'];
const read = (...path) => readFileSync(join(...path), 'utf8')
	.replaceAll('\r\n', '\n').replace(/[ \t]+$/gm, '').replace(/^\n+|\n+$/g, '');
const own = read(desktop, '../LICENSE');

/** The crates one program links, or runs macros from, on any target. The two programs have their own lockfiles. */
function crates(manifest) {
	const found = new Map();
	for (const target of TARGETS) {
		const { packages, resolve } = JSON.parse(execFileSync('cargo', [
			'metadata', '--locked', '--format-version', '1', '--filter-platform', target,
			'--manifest-path', join(desktop, manifest)
		], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] }));
		const nodes = new Map(resolve.nodes.map((node) => [node.id, node]));
		const reached = new Set([resolve.root]);
		for (const id of reached)
			for (const dep of nodes.get(id).deps)
				if (dep.dep_kinds.some(({ kind }) => kind === null)) reached.add(dep.pkg);
		for (const crate of packages)
			if (reached.has(crate.id) && crate.source) found.set(`${crate.name} ${crate.version}`, crate);
	}
	return found;
}

/** A crate's license and notice files. Where MIT is one of the choices, its text is enough. */
function licenseTexts({ manifest_path, license }) {
	const folder = dirname(manifest_path);
	const files = readdirSync(folder).sort().filter((file) =>
		/^(licen[sc]e|copying|notice|unlicense|copyright)/i.test(file) && !/\.(html|json|spdx)$/i.test(file));
	const mit = /\bMIT\b/.test(license) && !/\bAND\b/.test(license) ? files.filter((file) => /mit/i.test(file)) : [];
	return (mit.length ? mit : files).flatMap((file) => {
		const path = join(folder, file);
		return statSync(path).isDirectory() ? readdirSync(path).sort().map((inner) => read(path, inner)) : [read(path)];
	});
}

const all = [...new Map([...crates('src-tauri/Cargo.toml'), ...crates('mcp/Cargo.toml')]).values()]
	.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1));

const mitFor = (authors) => own.replace(/^Copyright .*$/m, `Copyright (c) ${authors.map((author) => author.replace(/ <.*>$/, '')).join(', ')}`);
const textsOf = (name) => licenseTexts(all.find((crate) => crate.name === name));
// Crates published without a license file: the text from a sibling crate, or a copy from their repository.
const SIBLINGS = { 'alloc-stdlib': 'alloc-no-stdlib', 'libappindicator-sys': 'libappindicator', selectors: 'cssparser' };
const REPOSITORIES = {
	'https://github.com/madsmtm/objc2': 'objc2.txt',
	'https://github.com/wravery/webview2-rs': 'webview2-com.txt'
};

const problems = [];
const entries = all.map((crate) => {
	const { name, version, license, repository, authors } = crate;
	// MPL-2.0 is the strongest copyleft accepted. A crate that also offers another license is used under that one.
	if (!license || license.split(/ OR |\//).every((choice) => /GPL|EPL|EUPL|CDDL|OSL|CC-BY-SA|SSPL/.test(choice)))
		problems.push(`${name} ${version}: check its license (${license})`);
	let texts = licenseTexts(crate);
	if (!texts.length && SIBLINGS[name]) texts = textsOf(SIBLINGS[name]);
	if (!texts.length && REPOSITORIES[repository]) texts = [read(desktop, 'scripts/notices', REPOSITORIES[repository])];
	// Otherwise the standard MIT text with the authors the crate names.
	if (!texts.length && /\bMIT\b/.test(license) && !/\bAND\b/.test(license) && authors.length) texts = [mitFor(authors)];
	if (!texts.length) problems.push(`${name} ${version}: no license text (${license}; ${authors.join(', ')})`);
	const source = `https://crates.io/crates/${name}/${version}`;
	return {
		label: `${name} ${version} (${license}), ${repository ?? source}` +
			(/MPL/.test(license) ? `\n    Source code: ${source}` : ''),
		texts
	};
});
if (problems.length) throw new Error(`notices:\n${problems.join('\n')}`);
entries.push(
	{ label: 'Rust standard library (MIT OR Apache-2.0), https://github.com/rust-lang/rust', texts: [read(desktop, 'scripts/notices/rust-std.txt')] },
	{ label: 'Microsoft WebView2 loader, Windows only (BSD-3-Clause), https://www.nuget.org/packages/Microsoft.Web.WebView2', texts: [read(desktop, 'scripts/notices/webview2-loader.txt')] }
);

// Crates that share a text are listed together above it.
const groups = new Map();
for (const { label, texts } of entries)
	for (const text of texts) {
		const key = text.replace(/\s+/g, ' ');
		if (!groups.has(key)) groups.set(key, { labels: new Set(), text });
		groups.get(key).labels.add(label);
	}
const line = '='.repeat(78);
const notices = [
	`Third-party notices for PixelDoll Desktop: the Rust crates in its Windows, macOS and Linux apps.\n` +
		`PixelDoll's own license is in LICENSE.txt.`,
	...[...groups.values()].map(({ labels, text }) => `${line}\n${[...labels].join('\n')}\n${line}\n\n${text}`)
].join('\n\n\n') + '\n';

if (process.argv.includes('--check')) {
	if (readFileSync(output, 'utf8').replaceAll('\r\n', '\n') !== notices)
		throw new Error('THIRD-PARTY-NOTICES-RUST.txt is out of date. Run npm run notices in desktop/.');
} else writeFileSync(output, notices);
console.log(`Notices cover ${all.length} crates.`);
