<script lang="ts">
	// A creation panel's tab row as an index: ordinary links to the sections of one scrolling page, in the tab order, the
	// current one marked by the scroll (aria-current="location"). Not a tablist: nothing is hidden, so there are no tab
	// panels and no arrow-key roving. A changed section carries Bronze's dot, said in its description so names stay stable.
	import { t } from 'whisper-i18n/svelte';
	import type { CreationSection } from './creationPanel.ts';
	let {
		sections,
		current,
		onjump
	}: {
		sections: readonly CreationSection[];
		current: string;
		onjump: (id: string) => void;
	} = $props();
	const changedId = $props.id();
</script>

<nav class="creation-index" aria-label={t('creation.sections')}>
	{#each sections as section (section.id)}<a
			class="bu-action"
			data-variant="tab"
			href="#creation-{section.id}"
			data-trail="creation.index"
			aria-current={current === section.id ? 'location' : undefined}
			data-changed={section.changed || undefined}
			aria-describedby={section.changed ? changedId : undefined}
			onclick={(event) => {
				event.preventDefault();
				onjump(section.id);
			}}
			><span class="bu-tab-label"
				><span class="bu-tab-text" data-text={section.label}>{section.label}</span></span
			></a
		>{/each}
</nav>
<span hidden id={changedId}>{t('creation.changed')}</span>

<style>
	/* The Studio panel's tab row geometry (layout.css .equipment-modes), without its drag: this panel cannot close. */
	.creation-index {
		display: flex;
		flex: none;
		container: creation-index / inline-size;
	}
	.creation-index > a {
		flex: 1 1 0;
		justify-content: center;
		min-width: 44px;
		min-height: 44px;
		padding: 0;
		font-size: 15px;
	}
	@container creation-index (max-width: 370px) {
		.creation-index > a {
			flex: 1 1 auto;
			font-size: clamp(11px, 3.8cqi, 15px);
		}
	}
</style>
