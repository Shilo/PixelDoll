<script lang="ts">
	// Every artwork menu's Open in image editor… row (items, characters, moves and States). It opens the editor on the frame
	// the stage shows when it can, else on the first editable one. Like Rename…, a `locked` reason keeps it in place,
	// unavailable, with the reason underneath (docs/design/menus-and-details.md).
	import { t } from 'whisper-i18n/svelte';
	import { errorMessage, message } from '../lib/message.ts';
	import type { UnifiedEditorIntent } from '../lib/frames/unified-projection.ts';
	import { openingTrigger } from './experience/focus.ts';
	import { Brush } from './icons.ts';
	import { openerLabel } from './openerLabel.ts';
	import { toast } from './state.svelte.ts';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { launchUnifiedEditor } from './unifiedEditorLaunch.svelte.ts';

	let {
		locked = '',
		resolve,
		act,
		class: className = '',
		trail
	}: {
		/** Why it cannot open now; empty when it can. */
		locked?: string;
		/** The frame to open, found when chosen so it follows what the stage shows. */
		resolve: () => UnifiedEditorIntent | undefined | Promise<UnifiedEditorIntent | undefined>;
		/** Closes the menu, then runs the action. */
		act: (action: () => void) => void;
		class?: string;
		/** Static name for the problem-report trail (a string literal, never data). */
		trail?: string;
	} = $props();
	const reason = $props.id();
</script>

<button
	class={['row bu-action', className]}
	data-variant="quiet"
	role="menuitem"
	aria-haspopup="dialog"
	data-trail={trail}
	aria-disabled={locked ? 'true' : undefined}
	aria-describedby={locked ? reason : undefined}
	onclick={() => {
		if (locked) return;
		const opener = openingTrigger() ?? undefined;
		act(async () => {
			try {
				const intent = await resolve();
				if (!intent || !launchUnifiedEditor(intent, opener))
					toast(message('imageEditor.unified.unavailable'), { tone: 'warning' });
			} catch (error) {
				toast(errorMessage(error), { tone: 'danger', error });
			}
		});
	}}
	><Brush size={16} aria-hidden="true" /><span class="row-name"
		>{openerLabel(t('imageEditor.unified.open'))}{#if locked}<small class="row-reason" id={reason}
				>{locked}</small
			>{/if}</span
	><SurfaceChevron /></button
>
