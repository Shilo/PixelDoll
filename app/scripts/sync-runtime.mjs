import { readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import ts from 'typescript';
import { CURRENT_FORMAT, EXPORT_ENGINES } from '../src/lib/store/manifest.ts';
import { assertEmbeddable } from './runtime-modules.mjs';

const directory = new URL('../src/lib/runtime/', import.meta.url);
const options = { ...(await resolveConfig(fileURLToPath(new URL('sources.ts', directory)))) };
const declarations = [];
for (const path of ['../store/manifest.ts', '../rig/rig.ts', '../image/png.ts']) {
	const text = await readFile(new URL(path, directory), 'utf8');
	const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
	for (const statement of source.statements) {
		if (
			path === '../rig/rig.ts' &&
			ts.isInterfaceDeclaration(statement) &&
			statement.name.text === 'AnimationJointObservation'
		)
			continue;
		if (ts.isTypeAliasDeclaration(statement)) declarations.push(statement.getText(source));
		if (!ts.isInterfaceDeclaration(statement)) continue;
		const internal = statement.members.filter(
			(member) =>
				(path === '../rig/rig.ts' &&
					statement.name.text === 'RigAnimation' &&
					member.name?.getText(source) === 'jointObservations') ||
				(path === '../store/manifest.ts' &&
					statement.name.text === 'Layer' &&
					member.name?.getText(source) === 'independentMirrors') ||
				ts.getJSDocTags(member).some((tag) => tag.tagName.text === 'internal')
		);
		let declaration = statement.getText(source);
		for (const member of internal.reverse()) {
			const first = member.getStart(source, true);
			const offset = statement.getStart(source);
			const start = text.lastIndexOf('\n', first - 1) + 1 - offset;
			const end = text.indexOf('\n', member.end) + 1 - offset;
			declaration = declaration.slice(0, start) + declaration.slice(end);
		}
		declarations.push(declaration);
	}
}
const runtimeTypes = await format(
	declarations
		.join('\n\n')
		.replaceAll('typeof CURRENT_FORMAT', JSON.stringify(CURRENT_FORMAT))
		.replaceAll('typeof EXPORT_ENGINES', `readonly ${JSON.stringify(EXPORT_ENGINES)}`),
	{ ...options, parser: 'typescript' }
);

/** @param {URL} directory @param {boolean} check */
export async function syncRuntime(directory, check) {
	/** @type {Record<string, string>} */
	const sources = {};
	for (const name of (await readdir(directory)).filter((name) => name.endsWith('.js')).sort())
		sources[name] = await readFile(new URL(name, directory), 'utf8');
	assertEmbeddable(sources);
	const target = new URL('sources.ts', directory);
	const content = await format(
		`export const runtimeSources: Readonly<Record<string, string>> = ${JSON.stringify(sources)};\nexport const runtimeTypes = ${JSON.stringify(runtimeTypes)};\n`,
		{ ...options, parser: 'typescript' }
	);
	if (check) {
		for (const [name, expected] of [
			['sources.ts', content],
			['types.d.ts', runtimeTypes]
		])
			if (
				(await readFile(new URL(name, directory), 'utf8')).replaceAll('\r\n', '\n') !==
				expected.replaceAll('\r\n', '\n')
			)
				throw new Error('Runtime export sources are stale. Run npm run runtime:sync.');
	} else {
		await writeFile(target, content);
		await writeFile(new URL('types.d.ts', directory), runtimeTypes);
	}
}

if (import.meta.main) await syncRuntime(directory, process.argv.includes('--check'));
