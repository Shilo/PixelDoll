import { expect, type Locator } from '@playwright/test';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * An AI model picker (ModelPicker.svelte) found by its field name: its trigger reads "<name>: <use>, <model>" and holds
 * the chosen ID as its value. selectOption opens the popover and picks a choice by its stored ID, like a native select.
 */
export function modelPicker(scope: Locator, name = 'AI model') {
	const trigger = scope.getByRole('button', { name: new RegExp(`^${escape(name)}: `) });
	const menu = scope.page().locator('.model-menu:popover-open');
	return Object.assign(trigger, {
		menu,
		rows: menu.getByRole('menuitemradio'),
		async open() {
			if (!(await menu.isVisible())) await trigger.click();
			await expect(menu).toBeVisible();
			return menu;
		},
		async selectOption(id: string) {
			if (!(await menu.isVisible())) await trigger.click();
			await menu.locator(`[role=menuitemradio][value="${id}"]`).click();
			await expect(menu).toBeHidden();
		}
	});
}
