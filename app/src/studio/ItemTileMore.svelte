<script lang="ts">
	import { t } from 'svelte-whisper/svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import { EllipsisVertical } from './icons.ts';

	let { name, ...button }: HTMLButtonAttributes & { name: string } = $props();
</script>

<button
	{...button}
	type="button"
	class="bu-tile-more tile-more hover-actions-button"
	aria-haspopup="menu"
	aria-label={t('wardrobe.moreOptionsForName', { name })}
	title={t('wardrobe.titleOptions')}><EllipsisVertical size={18} aria-hidden="true" /></button
>
