<script lang="ts">
	// Before a sign-in that reloads this browser tab: a PixelLab key that is not remembered lives only in this page, so the
	// person can remember it first instead of connecting again afterwards. Agent mode connects again by itself, and its dev
	// server's key must never be saved; the desktop app and workspace copies keep the page or cannot save the key.
	import { tick } from 'svelte';
	import { t } from 'whisper-i18n/svelte';
	import { app, rememberKey } from '../lib/app.svelte.ts';
	import { displayError } from '../lib/i18n.ts';
	import { isDesktop } from '../lib/renderer.ts';
	import { workspaceCopy } from '../lib/store/workspace-mode.ts';
	import { experience } from './experience/state.svelte.ts';
	import { hasKeptForms } from './formDrafts.ts';
	import { KeyRound, TriangleAlert } from './icons.ts';
	import SettingsItemButton from './SettingsItemButton.svelte';

	let { disabled = false }: { disabled?: boolean } = $props();
	// Creation forms live only in this page too. One under Settings is mounted and keeps its input when it closes.
	const formsCleared = $derived(!isDesktop() && (!!experience.creation || hasKeptForms()));
	let problem = $state('');
	let done = $state('');
	let anchor = $state<HTMLElement>();
	const offered = $derived(
		!isDesktop() &&
			!workspaceCopy &&
			import.meta.env.MODE !== 'agent' &&
			!!app.key &&
			!app.remembered
	);
	// A later key that is not remembered offers this again, so the old confirmation goes.
	$effect(() => {
		if (offered) done = '';
	});

	async function remember(event: MouseEvent) {
		// This button goes away once the key is remembered, so focus moves on to the sign-in after it.
		const area = (event.currentTarget as HTMLElement).closest('section, dialog');
		problem = '';
		try {
			// Another tab forgot the key meanwhile: its Forget takes the key away, so there is nothing to confirm.
			if (!rememberKey()) return;
			done = t('cloudSync.keyRemembered');
			await tick();
			const next = [...(area?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])].find(
				(button) =>
					!!anchor && !!(anchor.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING)
			);
			next?.focus();
		} catch (error) {
			problem = displayError(error);
		}
	}
</script>

{#if formsCleared}<p class="bu-muted settings-description">{t('cloudSync.formsCleared')}</p>{/if}
{#if offered}
	<p class="bu-muted settings-description">{t('cloudSync.keyNotRemembered')}</p>
	<SettingsItemButton {disabled} onclick={remember}>
		<KeyRound size={18} aria-hidden="true" />{t('cloudSync.rememberKey')}
	</SettingsItemButton>
	{#if problem}<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
			<TriangleAlert size={16} aria-hidden="true" /><span>{problem}</span>
		</p>{/if}
{/if}
{#if done}<p class="bu-muted settings-description">{done}</p>{/if}
<!-- Mounted from the start, so screen readers announce the message when it fills in. -->
<span class="bu-sr" role="status" aria-live="polite">{done}</span>
<span bind:this={anchor} hidden></span>
