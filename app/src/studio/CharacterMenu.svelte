<script lang="ts">
	// A character's actions, the same rows wherever its ⋮ opens: its row in the character lists (with View and edit
	// first) and its View and edit window (without). Opening rows first; frame, directions and cost tools live in the
	// window, beside what they change; like every object's menu it ends with Rename, Download ZIP and Move to Trash
	// (docs/design/menus-and-details.md).
	import { t } from 'whisper-i18n/svelte';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { openerLabel } from './openerLabel.ts';
	import {
		doc,
		openAppearance,
		openRename,
		removeAllExtraParts,
		store,
		ui
	} from './state.svelte.ts';
	import { openSource } from '../lib/dress/project.ts';
	import OpenInEditorRow from './OpenInEditorRow.svelte';
	import {
		editorLock,
		firstUnifiedBodyFrame,
		itemEditIntent
	} from './unifiedEditorLaunch.svelte.ts';
	import { downloadCharacterZip } from './download.svelte.ts';
	import { Download, Eye, Scissors, Sparkles } from './icons.ts';
	import DeleteRow from './DeleteRow.svelte';
	import { cleansExtraParts } from '../lib/items/extra-parts.ts';
	import DemoCopyRow from './DemoCopyRow.svelte';
	import RenameRow from './RenameRow.svelte';

	let {
		id,
		close,
		inWindow = false,
		leave
	}: {
		id: string;
		/** Hides the menu before an action runs. */
		close: () => void;
		/** Opened from the character's own window: no View and edit row, and the sheets it opens return there. */
		inWindow?: boolean;
		/** Remembers the window's place before Rename or Move to Trash opens over it; both return there. */
		leave?: () => void;
	} = $props();
	const editable = $derived(id.startsWith('rig-') || id.startsWith('fixture:'));
	// Only when some worn item could have extra parts: the check reads item records, never pixels.
	const cleanable = $derived.by(() => {
		const project = id === doc.id ? store.project : null;
		return !!project?.manifest.items.some((item) => cleansExtraParts(project, item));
	});
	// The open character's artwork is checked here; another character's is checked when it loads.
	const editLock = $derived.by(() => {
		const lock = editorLock(id);
		const base = store.project?.manifest.rig.baseItem;
		if (lock || id !== doc.id) return lock;
		return base && itemEditIntent(base) ? '' : t('imageEditor.unified.unavailable');
	});
	/** The open character opens on the stage's frame; another loads first, without touching the stage. */
	async function bodyIntent() {
		if (id === doc.id) {
			const base = store.project?.manifest.rig.baseItem;
			return base
				? itemEditIntent(base, { facing: ui.dir, frame: ui.frame, clip: ui.anim })
				: undefined;
		}
		const { project } = await openSource(id);
		const first = firstUnifiedBodyFrame(project, project.manifest.rig.directions);
		return first && { ...first, projectId: id, tool: 'pencil' as const };
	}
	/** Close this menu and any menu it was opened from (the header picker), then go. */
	function go(action: () => void) {
		close();
		document
			.querySelectorAll<HTMLElement>('[popover]:popover-open')
			.forEach((popover) => popover.hidePopover());
		action();
	}
</script>

{#if !inWindow}<button
		class="row bu-action"
		data-variant="quiet"
		role="menuitem"
		data-trail="characterMenu.details"
		onclick={() =>
			go(() => {
				ui.details = id;
				ui.sheet = 'details';
			})}><Eye size={16} />{openerLabel(t('common.detailsMenu'))}<SurfaceChevron /></button
	>{/if}
{#if editable}<OpenInEditorRow
		trail="characterMenu.openEditor"
		locked={editLock}
		act={go}
		resolve={bodyIntent}
	/>
	<hr class="bu-separator" />{/if}
{#if id.startsWith('rig-')}<button
		class="row bu-action"
		data-variant="quiet"
		role="menuitem"
		aria-haspopup="dialog"
		data-trail="characterMenu.appearance"
		onclick={() => go(() => openAppearance(id))}
		><Sparkles size={16} aria-hidden="true" />{t('appearance.action')}<SurfaceChevron /></button
	>{/if}
{#if id.startsWith('rig-') && cleanable}<button
		class="row bu-action"
		data-variant="quiet"
		role="menuitem"
		data-trail="characterMenu.removeExtraParts"
		onclick={() => go(() => void removeAllExtraParts())}
		><Scissors size={16} aria-hidden="true" />{t('itemPane.removeExtraParts')}</button
	>{/if}
<DemoCopyRow {id} {close} />
<RenameRow
	trail="characterMenu.rename"
	locked={id.startsWith('fixture:') ? t('characterActions.demoRenameLocked') : ''}
	onclick={() =>
		go(() => {
			leave?.();
			openRename(id, inWindow ? { back: 'details' } : {});
		})}
/>
<button
	class="row bu-action"
	data-variant="quiet"
	role="menuitem"
	data-trail="characterMenu.download"
	onclick={() => go(() => void downloadCharacterZip(id))}
	><Download size={16} />{t('common.downloadZip')}</button
>
<hr class="bu-separator" />
<DeleteRow
	opens
	trail="characterMenu.delete"
	label={t('characterActions.labelDeleteCharacter')}
	locked={id.startsWith('fixture:') ? t('characterActions.demoDeleteLocked') : ''}
	onclick={() =>
		go(() => {
			leave?.();
			ui.deleting = id;
			ui.sheet = 'delete';
		})}
/>
