import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

export const NOTICES = 'THIRD-PARTY-NOTICES.txt';
const PACKAGE = /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/;
const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n').trim();

/** Ships PixelDoll's license and the license files of every npm package whose code or styles are in the build. */
export function thirdPartyNotices(): Plugin {
	return {
		name: 'pixeldoll-notices',
		apply: 'build',
		generateBundle(_, bundle) {
			const packages = new Set<string>();
			for (const chunk of Object.values(bundle))
				if (chunk.type === 'chunk')
					for (const id of chunk.moduleIds) {
						const root = PACKAGE.exec(id.replaceAll('\\', '/'))?.[0];
						if (root) packages.add(root);
					}
			const sections = [...packages].sort().map((root) => {
				const { name, version } = JSON.parse(read(`${root}/package.json`)) as {
					name: string;
					version: string;
				};
				const files = readdirSync(root)
					.filter((file) => /^(?:licen[cs]e|notice|third[-_]party)/i.test(file))
					.sort();
				if (!files.length) throw new Error(`notices: ${name} ships no license file`);
				return [`${name} ${version}`, ...files.map((file) => read(`${root}/${file}`))].join('\n\n');
			});
			this.emitFile({
				type: 'asset',
				fileName: NOTICES,
				source:
					[
						`PixelDoll\n\n${read(fileURLToPath(new URL('../LICENSE', import.meta.url)))}`,
						'Third-party software in this build. Icon artwork notices are also in icons/.',
						...sections
					].join(`\n\n${'='.repeat(80)}\n\n`) + '\n'
			});
		}
	};
}
