<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	import { t } from 'whisper-i18n/svelte';

	// Only the override is editable. An empty field always follows the current suggestion.
	let {
		label,
		value = $bindable(),
		placeholder,
		...input
	}: {
		label: string;
		value: string;
		placeholder: string;
	} & Pick<
		HTMLInputAttributes,
		'id' | 'title' | 'maxlength' | 'disabled' | 'aria-invalid' | 'oninput'
	> = $props();
</script>

<label class="field">
	<span class="label">{label} <span class="faint">{t('common.optional')}</span></span>
	<input class="bu-input input" type="text" {...input} {placeholder} bind:value />
</label>
