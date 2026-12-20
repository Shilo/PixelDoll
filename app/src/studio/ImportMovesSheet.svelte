<script lang="ts">
	// Import moves or states from a ZIP: opened by a ZIP dropped on Moves or States, or from the Import link on New move or
	// New state, which Back returns to.
	import { t } from 'whisper-i18n/svelte';
	import { untrack } from 'svelte';
	import { app, getKeyRevision } from '../lib/app.svelte.ts';
	import ImportMovesPane from './ImportMovesPane.svelte';
	import ImportFoot from './ImportFoot.svelte';
	import { MoveImporter } from './moveImporter.svelte.ts';
	import { canDraw, cancelLaunch, drawClip } from './drawing.svelte.ts';
	import Sheet from './Sheet.svelte';
	import { experience } from './experience/state.svelte.ts';
	import { preventFileNavigation } from './fileDrop.ts';
	import { activeStoredProject, openPixelLabClipImport, takeImport, ui } from './state.svelte.ts';

	// Read once: the sheet is mounted again for the other kind.
	const states = ui.sheet === 'importStates';
	const opening = takeImport(states ? 'states' : 'moves');
	const pixelLabId = opening?.pixelLabId;
	// Pictures of the move or State, one per frame, open in the drawing surface to line up and finish there.
	const importer = new MoveImporter((files) =>
		drawClip(states ? 'state' : 'move', t(states ? 'drawing.stateName' : 'drawing.moveName'), files)
	);
	if (opening?.files) void importer.read(opening.files);
	if (pixelLabId) void importer.readPixelLab(pixelLabId, states ? 'state' : 'move');
	function reloadPixelLab() {
		const linked = opening && activeStoredProject(opening.projectId)?.character?.id;
		if (!linked) {
			ui.sheet = null;
			return;
		}
		if (!importer.gone && app.key && !app.keyRejected)
			void importer.readPixelLab(linked, states ? 'state' : 'move');
		else openPixelLabClipImport(states ? 'states' : 'moves');
	}
	$effect(() => {
		if (!pixelLabId) return;
		getKeyRevision();
		void app.keyRejected;
		activeStoredProject()?.character?.id;
		untrack(() => importer.checkSource());
	});
	$effect(() => () => {
		importer.close();
		cancelLaunch();
	});
	// Read once: over New move or New state, Back returns to it.
	const overCreation = experience.screen === 'creation';
</script>

<svelte:window
	ondragover={pixelLabId ? preventFileNavigation : undefined}
	ondrop={pixelLabId ? preventFileNavigation : undefined}
/>
<Sheet
	title={t(states ? 'moveImport.importStates' : 'moveImport.importMoves')}
	className="importing"
	locked={importer.saving || (importer.busy && !!importer.review)}
	onclose={() => (ui.sheet = null)}
	back={overCreation ? () => (ui.sheet = null) : undefined}
	backTo={t(states ? 'moves.addState' : 'moves.add')}
	footer={importer.ready ? importFoot : undefined}
>
	<ImportMovesPane
		{importer}
		onreload={pixelLabId ? reloadPixelLab : undefined}
		art={canDraw() ? t(states ? 'drawing.stateArt' : 'drawing.moveArt') : undefined}
		onqueued={() => (ui.sheet = 'move')}
	/>
</Sheet>

{#snippet importFoot()}
	<ImportFoot
		busy={importer.busy}
		disabled={!importer.chosen.length || !!importer.blocked}
		onimport={() => void importer.save()}
	/>
{/snippet}
