<script lang="ts">
	import { Ring } from '@shilo/bronze-ui/svelte';
	import { t } from 'whisper-i18n/svelte';
</script>

<!-- A spinner says enough on the stage; the words are for screen readers. -->
<span class="world-loading" role="status"
	><Ring size={28} /><span class="world-loading-label">{t('common.loading')}</span></span
>
