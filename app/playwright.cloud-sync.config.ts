import { defineConfig } from '@playwright/test';
import base from './playwright.config.ts';

const studio = base.projects!.find(({ name }) => name === 'studio')!;

export default defineConfig({
	...base,
	projects: [
		...(['chromium', 'firefox', 'webkit'] as const).map((browserName) => ({
			name: browserName,
			testMatch: 'cloud-sync.spec.ts',
			// Each Windows WebKit profile launches a separate process. Per-action waits still apply.
			...(browserName === 'webkit' && process.platform === 'win32' ? { timeout: 240_000 } : {}),
			use: {
				...studio.use,
				browserName,
				...(browserName !== 'chromium' ? { launchOptions: {}, channel: undefined } : {})
			}
		})),
		{
			name: 'chromium-to-firefox',
			testMatch: 'cloud-sync.spec.ts',
			grep: /phone generation reaches/,
			use: { ...studio.use, browserName: 'chromium' }
		}
	]
});
