import type { Locator } from '@playwright/test';

export const customPreset = (panel: Locator, group: 'Direction presets' | 'Body size presets') =>
	panel
		.getByRole('radiogroup', { name: group, exact: true })
		.getByRole('radio', { name: 'Custom', exact: true });
