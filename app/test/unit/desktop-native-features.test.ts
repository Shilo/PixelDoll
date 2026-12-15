// What a desktop shell advertises in rendererFeatures decides what AI apps may ask for on macOS and Linux, whose
// webviews have neither the save picker nor the folder picker. Each case loads fresh modules: the features are read once.
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('../../src/lib/store/workspace-mode.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/workspace-mode.ts')>()),
	// A workspace copy has no approved export folder, so Save As is the only way to save a file.
	workspaceCopy: true
}));

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

const folderPublishTools = [
	'publish_project_folder',
	'plan_project_folder_publish',
	'manage_project_folder'
];

async function discover(rendererFeatures: string[]) {
	vi.stubGlobal('navigator', { locks: {} });
	vi.stubGlobal('window', {
		__TAURI__: { core: { invoke: vi.fn(async () => ({ rendererFeatures })) } },
		isSecureContext: true
	});
	vi.resetModules();
	const [{ loadDesktopFeatures }, tools] = await Promise.all([
		import('../../src/desktop/native.ts'),
		import('../../src/studio/automation/toolCatalog.ts')
	]);
	await loadDesktopFeatures();
	const listed = tools.listTools('desktop');
	return {
		names: listed.map(({ name }) => name),
		delivery: (name: string) =>
			listed.find((tool) => tool.name === name)?.inputSchema.properties?.delivery?.enum,
		preferred: tools.preferredExportDelivery('desktop')
	};
}

test('a shell without the features keeps Save As and project folders hidden', async () => {
	const old = await discover([]);
	expect(old.names).not.toContain('share_media');
	expect(old.delivery('export_character')).toEqual(['download']);
	expect(old.preferred).toBeUndefined();
	for (const name of folderPublishTools) expect(old.names).not.toContain(name);
});

test('a shell advertising them offers Save As and project folders without the webview pickers', async () => {
	const native = await discover(['native-save-as', 'native-project-folder']);
	expect(native.delivery('share_media')).toEqual(['picker']);
	expect(native.delivery('export_character')).toEqual(['download', 'picker']);
	expect(native.preferred).toBe('picker');
	expect(native.names).toEqual(expect.arrayContaining(folderPublishTools));
});
