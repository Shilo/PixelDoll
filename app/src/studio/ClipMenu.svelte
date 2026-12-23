<script lang="ts">
	// A move's or State's actions, the same rows wherever its ⋮ opens: its row in the Moves or States tab (with View and
	// edit first) and its View and edit window (without). Frame tools, Redraw, new States and item drawing live in the
	// window, beside the frames they change; Open in image editor… is the shortcut to its frames; like every object's
	// menu it ends with Rename, Download ZIP and Move to Trash (docs/design/menus-and-details.md).
	import { t } from 'whisper-i18n/svelte';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { openerLabel } from './openerLabel.ts';
	import DeleteRow from './DeleteRow.svelte';
	import OpenInEditorRow from './OpenInEditorRow.svelte';
	import RenameRow from './RenameRow.svelte';
	import { Download, Eye, Sparkles } from './icons.ts';
	import { displayTabError } from './tabGuidance.svelte.ts';
	import { doc, isDemo, openNewMove, openNewState, openRename, store, ui } from './state.svelte.ts';
	import { DEFAULT_MOVE } from '../lib/rig/rig.ts';
	import { clipEditIntent, editorLock } from './unifiedEditorLaunch.svelte.ts';
	import { downloadMoveZip } from './download.svelte.ts';
	import { moveDeletionBlocked, stateCaptureSource } from './moveActions.svelte.ts';

	let {
		id,
		kind,
		close,
		inWindow = false,
		leave,
		ontrash
	}: {
		/** The move or State. */
		id: string;
		kind: 'move' | 'state';
		/** Hides the menu before an action runs. */
		close: () => void;
		/** Opened from its own window: no View and edit row, and Rename returns there. */
		inWindow?: boolean;
		/** Remembers the window's place before Rename opens over it. */
		leave?: () => void;
		/** Asks before moving it to the Trash. */
		ontrash: () => void;
	} = $props();
	const trashLocked = $derived(displayTabError(moveDeletionBlocked(id)));
	const base = $derived(store.project?.manifest.rig.baseItem ?? '');
	const canCopy = $derived(
		!isDemo() &&
			id !== DEFAULT_MOVE &&
			(kind === 'move' ||
				Boolean(store.project && stateCaptureSource(store.project.manifest, id)?.drawn.length))
	);
	function makeCopy() {
		close();
		leave?.();
		const back = inWindow ? 'clip' : null;
		if (kind === 'state') openNewState(id, back, true);
		else openNewMove('', back, id);
	}
	// Standing is the reference pose the editor shows read-only.
	const editLock = $derived(
		editorLock(doc.id, id === DEFAULT_MOVE) ||
			(clipEditIntent(base, id) ? '' : t('imageEditor.unified.unavailable'))
	);
</script>

{#if !inWindow}<button
		class="row bu-action"
		data-variant="quiet"
		role="menuitem"
		data-trail="clipMenu.details"
		onclick={() => {
			close();
			ui.clip = id;
			ui.sheet = 'clip';
		}}><Eye size={16} />{openerLabel(t('common.detailsMenu'))}<SurfaceChevron /></button
	>{/if}
<OpenInEditorRow
	trail="clipMenu.openEditor"
	locked={editLock}
	act={(action) => {
		close();
		action();
	}}
	resolve={() => clipEditIntent(base, id, { facing: ui.dir, frame: ui.frame, clip: ui.anim })}
/>
<hr class="bu-separator" />
{#if canCopy}
	<button
		class="row bu-action"
		data-variant="quiet"
		role="menuitem"
		data-trail="clipMenu.makeCopy"
		onclick={makeCopy}
	>
		<Sparkles size={16} aria-hidden="true" />{openerLabel(
			t(kind === 'state' ? 'stateCapture.copyPose' : 'moveSheet.copyMotion')
		)}<SurfaceChevron />
	</button>
	<hr class="bu-separator" />
{/if}
<RenameRow
	trail="clipMenu.rename"
	locked={isDemo() ? t('savedActions.demoRenameLocked') : ''}
	onclick={() => {
		close();
		leave?.();
		openRename(doc.id, { moveId: id, ...(inWindow ? { back: 'clip' as const } : {}) });
	}}
/>
<button
	class="row bu-action"
	data-variant="quiet"
	role="menuitem"
	data-trail="clipMenu.download"
	onclick={() => {
		close();
		void downloadMoveZip(id);
	}}><Download size={16} />{t('common.downloadZip')}</button
>
<hr class="bu-separator" />
<DeleteRow
	opens
	trail="clipMenu.delete"
	label={kind === 'move' ? t('savedActions.labelDeleteMove') : t('savedActions.labelDeleteState')}
	locked={trashLocked}
	onclick={() => {
		close();
		ontrash();
	}}
/>
