<script lang="ts">
	import { t } from 'whisper-i18n/svelte';
	let { id, name }: { id: string; name: string } = $props();
</script>

{#if id.startsWith('fixture:')}<span class="demo-name"
		><span class="demo-name-text">{name.replace(/ \(demo\)$/i, '')}</span>
		<span class="badge">{t('characterName.demo')}</span></span
	>{:else}{name}{/if}

<style>
	/* The name gives way before the badge does. */
	.demo-name {
		display: inline-flex;
		align-items: center;
		gap: var(--bu-space-2);
		max-width: 100%;
		vertical-align: bottom;
	}
	.demo-name-text {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.badge {
		flex: none;
		/* Shorter than the name's line, so a demo row is no taller than the others. */
		height: 16px;
		/* Its fill matches a selected row and nearly the stage, so an edge keeps its shape. */
		box-shadow: inset 0 0 0 1px var(--bu-rim);
		font-family: var(--bu-font);
		line-height: 1;
	}
</style>
