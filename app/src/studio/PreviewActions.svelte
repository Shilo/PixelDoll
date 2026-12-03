<script lang="ts" module>
	import type { UnifiedEditorIntent } from '../lib/frames/unified-projection.ts';

	export type PreviewEdit = { label: string; intent: UnifiedEditorIntent };
</script>

<script lang="ts">
	import { t } from 'svelte-whisper';
	import { navigateMenu, popoverFocus } from './experience/focus.ts';
	import { Maximize, Pencil } from './icons.ts';
	import PopoverArrow from './PopoverArrow.svelte';
	import { launchUnifiedEditor } from './unifiedEditorLaunch.svelte.ts';

	type Actions = {
		label: string;
		preview?: { label: string; run: () => void };
		edits: PreviewEdit[];
		edit?: (intent: UnifiedEditorIntent, trigger: HTMLElement) => void;
		pause?: () => () => void;
	};
	let menu: HTMLElement;
	let actions = $state.raw<Actions>();
	let opener: HTMLElement;
	let resume: (() => void) | undefined;
	$effect(() => () => restorePlayback());

	export function show(trigger: HTMLElement, next: Actions) {
		const edit = next.edit ?? launchUnifiedEditor;
		if (!next.edits.length) {
			next.preview?.run();
		} else if (!next.preview && next.edits.length === 1) {
			edit(next.edits[0].intent, trigger);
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
		{#if actions}
			{@const { label, preview, edits, edit = launchUnifiedEditor } = actions}
			<div
				role="menu"
				aria-label={label}
				tabindex="-1"
				onkeydown={(event) => {
					if (event.key === 'Tab') menu.hidePopover();
					else navigateMenu(event.currentTarget, event);
				}}
			>
				{#if preview}
					<button
						class="row bu-action"
						data-variant="quiet"
						role="menuitem"
						onclick={() => choose(preview.run)}
					>
						<Maximize size={16} aria-hidden="true" />{preview.label}
					</button>
				{/if}
				{#each edits as { label: name, intent } (intent.itemId)}
					<button
						class="row bu-action"
						data-variant="quiet"
						role="menuitem"
						onclick={() => choose(() => edit(intent, opener))}
					>
						<Pencil size={16} aria-hidden="true" />{t('frameEditor.unified.editArtwork', { name })}
					</button>
				{/each}
			</div>
		{/if}
	</div>
</div>

<style>
	:global(.studio-app) .preview-actions {
		width: min(224px, calc(100vw - 16px));
	}
	.row {
		text-align: start;
		overflow-wrap: anywhere;
	}
</style>
