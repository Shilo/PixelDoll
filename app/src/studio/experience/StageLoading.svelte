<script lang="ts">
	import { t } from 'svelte-whisper/svelte';
	import { LoaderCircle } from '../icons.ts';
</script>

<!-- A spinner says enough on the stage; the words are for screen readers. -->
<span class="world-loading" role="status"
	><LoaderCircle size={28} class="spin" aria-hidden="true" /><span class="world-loading-label"
		>{t('common.loading')}</span
	></span
>
