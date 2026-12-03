<script lang="ts">
	import { t } from 'svelte-whisper';
	import { desktopText } from '../../locales/desktop/index.ts';
	import { openSettings } from '../../studio/settingsNavigation.svelte.ts';
</script>

<div class="library-hint">
	<p class="bu-muted">{desktopText('firstRunSeparateLibrary')}</p>
	<button
		class="bu-action btn sm"
		data-variant="outline"
		type="button"
		onclick={() => openSettings('library', 'restore')}
	>
		{t('librarySettings.restoreFromBackup')}
	</button>
</div>

<style>
	.library-hint {
		display: flex;
		flex: none;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
		padding: 8px;
	}
	p {
		margin: 0;
	}
</style>
