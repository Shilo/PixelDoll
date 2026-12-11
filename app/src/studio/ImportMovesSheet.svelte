<script lang="ts">
	// Import moves or states from a ZIP: opened by a ZIP dropped on Moves or States, or from the Import link on New move or
	// New state, which Back returns to.
	import { t } from 'whisper-i18n/svelte';
	import ImportMovesPane from './ImportMovesPane.svelte';
	import ImportFoot from './ImportFoot.svelte';
	import { MoveImporter } from './moveImporter.svelte.ts';
	import Sheet from './Sheet.svelte';
	import { experience } from './experience/state.svelte.ts';
	import { takeImport, ui } from './state.svelte.ts';

	// Read once: the sheet is mounted again for the other kind.
	const states = ui.sheet === 'importStates';
	const opening = takeImport(states ? 'states' : 'moves');
	const importer = new MoveImporter();
	if (opening?.files) void importer.read(opening.files);
	$effect(() => () => {
		importer.gone = true;
	});
	// Read once: over New move or New state, Back returns to it.
	const overCreation = experience.screen === 'creation';
</script>

<Sheet
	title={t(states ? 'moveImport.importStates' : 'moveImport.importMoves')}
	className="importing"
	locked={importer.busy && !!importer.review}
	onclose={() => (ui.sheet = null)}
	back={overCreation ? () => (ui.sheet = null) : undefined}
	backTo={t(states ? 'moves.addState' : 'moves.add')}
	footer={importer.ready ? importFoot : undefined}
>
	<ImportMovesPane {importer} onqueued={() => (ui.sheet = 'move')} />
</Sheet>

{#snippet importFoot()}
	<ImportFoot
		busy={importer.busy}
		disabled={!importer.chosen.length || !!importer.blocked}
		onimport={() => void importer.save()}
	/>
{/snippet}
