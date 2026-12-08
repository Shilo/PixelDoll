<script lang="ts">
	import { t } from 'svelte-whisper/svelte';
	import type { UnifiedEditorIntent } from '../lib/frames/unified-projection.ts';
	import { navigateMenu, popoverFocus } from './experience/focus.ts';
	import { Maximize, Brush, PersonStanding } from './icons.ts';
	import PopoverArrow from './PopoverArrow.svelte';
	import { editActionLabel, launchUnifiedEditor } from './unifiedEditorLaunch.svelte.ts';

	type Actions = {
		label: string;
		enlarge: () => void;
		intent?: UnifiedEditorIntent;
		/** The facing shown, which names a mirrored facing's standing source. */
		facing?: string;
		pause?: () => () => void;
	};
	let menu: HTMLElement;
	let actions = $state.raw<Actions>();
	let opener: HTMLElement;
	let resume: (() => void) | undefined;
	$effect(() => () => restorePlayback());

	export function show(trigger: HTMLElement, next: Actions) {
		if (!next.intent) {
			next.enlarge();
		} else {
			if (menu.matches(':popover-open')) {
				menu.hidePopover();
				if (opener === trigger) return;
			}
			restorePlayback();
			resume = next.pause?.();
			opener = trigger;
			actions = next;
			menu.showPopover({ source: trigger });
		}
	}

	function restorePlayback() {
		resume?.();
		resume = undefined;
	}

	function choose(run: () => void) {
		menu.hidePopover();
		opener.focus({ preventScroll: true });
		restorePlayback();
		run();
	}
</script>

<div
	bind:this={menu}
	popover
	class="menu item-menu preview-actions bu-popover-anchor"
	data-placement="bottom-start"
	ontoggle={(event) => {
		popoverFocus(event);
		if (event.newState === 'closed') restorePlayback();
	}}
>
	<PopoverArrow />
	<div class="menu-surface bu-popover-surface bu-floating">
		{#if actions?.intent}
			{@const { label, enlarge, intent, facing } = actions}
			<div
				role="menu"
				aria-label={label}
				tabindex="-1"
				onkeydown={(event) => {
					if (event.key === 'Tab') menu.hidePopover();
					else navigateMenu(event.currentTarget, event);
				}}
			>
				<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					onclick={() => choose(enlarge)}
				>
					<Maximize size={16} aria-hidden="true" />{t('imageEditor.unified.enlarge')}
				</button>
				<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					onclick={() => choose(() => launchUnifiedEditor(intent, opener))}
				>
					{#if intent.standing}<PersonStanding size={16} aria-hidden="true" />{:else}<Brush
							size={16}
							aria-hidden="true"
						/>{/if}{editActionLabel(intent, facing)}
				</button>
			</div>
		{/if}
	</div>
</div>

<style>
	:global(.studio-app) .preview-actions {
		width: min(176px, calc(100vw - 16px));
	}
	.row {
		text-align: start;
		overflow-wrap: anywhere;
	}
</style>
