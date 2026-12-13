import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopVersion } from './version.mjs';

const desktop = fileURLToPath(new URL('../', import.meta.url));
const app = join(desktop, '../app');
const workspaceEnv = { ...process.env };
for (const key of [
	'TAURI_SIGNING_PRIVATE_KEY',
	'TAURI_SIGNING_PRIVATE_KEY_PATH',
	'TAURI_SIGNING_PRIVATE_KEY_PASSWORD'
]) delete workspaceEnv[key];
const run = (command, args, cwd = desktop, env = workspaceEnv) =>
	execFileSync(command, args, { cwd, stdio: 'inherit', env });
const node = (args, cwd, env) => run(process.execPath, args, cwd, env);

const args = process.argv.slice(2);
const isolated = args.includes('--isolated');
const bundleArgs = args.filter((arg) => arg !== '--isolated');
// The package version comes from the commit count (scripts/version.mjs). A caller that builds a fixed version, like the
// signed updater build or a local installer fixture, names it in PIXELDOLL_DESKTOP_VERSION.
const version = process.env.PIXELDOLL_DESKTOP_VERSION || desktopVersion();
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
	throw new Error(`Expected a stable desktop package version, not ${version}.`);
console.log(
	`PixelDoll Desktop ${version} (${process.env.PIXELDOLL_DESKTOP_VERSION ? 'PIXELDOLL_DESKTOP_VERSION' : 'commit count'})`
);
const companionEnv = { ...workspaceEnv, PIXELDOLL_DESKTOP_VERSION: version };
const explicitTarget = bundleArgs.find((arg) => arg.startsWith('--target='))?.slice('--target='.length);
const targetIndex = bundleArgs.indexOf('--target');
const target =
	explicitTarget ??
	(targetIndex !== -1 ? bundleArgs[targetIndex + 1] : undefined) ??
	/^host: (.+)$/m.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }))?.[1];
if (!target || !/^[a-z0-9_-]+$/.test(target)) throw new Error('Expected a Rust platform target.');
const suffix = target.includes('windows') ? '.exe' : '';

node(['scripts/sync-runtime.mjs', '--check'], app);
// The shell loads Studio from pixeldoll.app, so its bundled frontend is only the offline fallback page.
const nativeDist = join(desktop, 'dist-native');
rmSync(nativeDist, { recursive: true, force: true });
mkdirSync(nativeDist, { recursive: true });
copyFileSync(join(desktop, 'src-tauri/offline.html'), join(nativeDist, 'offline.html'));
copyFileSync(join(desktop, 'src-tauri/offline.js'), join(nativeDist, 'offline.js'));
if (isolated) {
	node([
		'node_modules/vite/bin/vite.js', 'build', '--mode', 'desktop',
		'--outDir', '../desktop/dist-isolated'
	], app);
	node(['scripts/dist-guard.mjs', '--desktop-isolated'], app);
	cpSync(join(desktop, 'dist-native'), join(desktop, 'dist-isolated'), { recursive: true });
}

const output = join(desktop, 'target', isolated ? 'mcp-isolated' : 'mcp');
// A universal Mac app needs a universal companion: Tauri bundles the sidecar named for the target it builds.
const universal = target === 'universal-apple-darwin';
const companionTargets = universal ? ['aarch64-apple-darwin', 'x86_64-apple-darwin'] : [target];
for (const companionTarget of companionTargets) run('cargo', [
	'build',
	'--release',
	'--locked',
	'--manifest-path',
	'mcp/Cargo.toml',
	'--target',
	companionTarget,
	'--target-dir',
	output,
	...(isolated ? ['--features', 'test-isolation'] : [])
], desktop, companionEnv);
const bin = join(desktop, isolated ? 'bin-isolated' : 'bin');
mkdirSync(bin, { recursive: true });
const companions = companionTargets.map((companionTarget) => join(output, companionTarget, 'release', `pixeldoll-mcp${suffix}`));
// Tauri compiles a universal shell once per architecture, and each of those builds checks for its own sidecar.
companionTargets.forEach((companionTarget, index) =>
	copyFileSync(companions[index], join(bin, `pixeldoll-mcp-${companionTarget}${suffix}`)));
if (universal) run('lipo', ['-create', '-output', join(bin, `pixeldoll-mcp-${target}`), ...companions]);

const cli = join(desktop, 'node_modules/@tauri-apps/cli');
const { bin: tauriBin } = JSON.parse(readFileSync(join(cli, 'package.json'), 'utf8'));
const tauriArgs = [
	join(cli, tauriBin.tauri),
	'build',
	'--ci',
	// First, so a caller's own --config (merged in order) still wins.
	'--config',
	JSON.stringify({ version }),
	...(isolated
		? ['--features', 'test-isolation', '--config', 'src-tauri/tauri.isolated.conf.json']
		: []),
	...bundleArgs
];
node(tauriArgs, desktop, isolated
	? { ...process.env, CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR ?? join(desktop, 'target', 'shell-isolated') }
	: process.env);
