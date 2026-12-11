<script lang="ts">
	// Import states from a ZIP: opened by a ZIP dropped on States, or from New state's Import states link, which Back
	// returns to.
	import { t } from 'whisper-i18n/svelte';
	import ImportMovesPane from './ImportMovesPane.svelte';
	import ImportFoot from './ImportFoot.svelte';
	import { MoveImporter } from './moveImporter.svelte.ts';
	import Sheet from './Sheet.svelte';
	import { experience } from './experience/state.svelte.ts';
	import { takeImport, ui } from './state.svelte.ts';

	const opening = takeImport('states');
	const importer = new MoveImporter();
	if (opening?.files) void importer.read(opening.files);
	$effect(() => () => {
		importer.gone = true;
	});
	// Read once: over New state, Back returns to it.
	const overCreation = experience.screen === 'creation';
</script>

<Sheet
	title={t('moveImport.importStates')}
	className="import-states-sheet importing"
	locked={importer.busy && !!importer.review}
	onclose={() => (ui.sheet = null)}
	back={overCreation ? () => (ui.sheet = null) : undefined}
	backTo={t('moves.addState')}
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
