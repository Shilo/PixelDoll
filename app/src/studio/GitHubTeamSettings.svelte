<script lang="ts">
	// Settings › Cloud Sync › GitHub: one sign-in for both GitHub features. Signing in lets Export commit to the user's
	// repositories; a team library is a separate, optional setup.
	import { onMount, type Snippet } from 'svelte';
	import { t } from 'whisper-i18n/svelte';
	import { displayError } from '../lib/i18n.ts';
	import { disconnectGitHub, githubSession } from '../lib/sync/github-connection.ts';
	import { GitHubApi } from '../lib/sync/providers/github-api.ts';
	import GitHubTeamSetup from './GitHubTeamSetup.svelte';
	import { Download, Github, TriangleAlert, Users } from './icons.ts';
	import { openerLabel } from './openerLabel.ts';
	import { openSettingsExport } from './settingsNavigation.svelte.ts';
	import SettingsItemButton from './SettingsItemButton.svelte';
	import { store } from './state.svelte.ts';
	import SurfaceChevron from './SurfaceChevron.svelte';

	let {
		disabled,
		libraryActive,
		connecting = $bindable(),
		onsignin,
		beforeSignIn
	}: {
		disabled: boolean;
		libraryActive: boolean;
		connecting: boolean;
		onsignin: () => void;
		/** Shown above the sign-in button, such as what signing in will reload away. */
		beforeSignIn?: Snippet;
	} = $props();

	const id = $props.id();
	let session = $state.raw<{ api: GitHubApi; login: string }>();
	let settingUp = $state(false);
	let loading = $state(true);
	let problem = $state('');

	const busy = $derived(disabled || loading || connecting);
	const character = $derived(!!store.project?.manifest);

	onMount(() => {
		void githubSession()
			.then((saved) => {
				session = saved && { api: new GitHubApi(saved.token), login: saved.login };
			})
			.catch((error: unknown) => (problem = displayError(error)))
			.finally(() => (loading = false));
	});

	async function signOut() {
		problem = '';
		try {
			await disconnectGitHub();
			session = undefined;
		} catch (error) {
			problem = displayError(error);
		}
	}
</script>

<section class="github" aria-labelledby="{id}-title">
	<h4 class="settings-label" id="{id}-title">GitHub</h4>
	{#if session}
		<p class="bu-muted settings-description">
			{t('github.signedIn', { login: session.login })}
		</p>
		<p class="bu-muted settings-description" id="{id}-export">
			{t(character ? 'github.exportReady' : 'github.openCharacter')}
		</p>
		<SettingsItemButton
			disabled={busy || !character}
			aria-haspopup="dialog"
			aria-describedby="{id}-export"
			onclick={openSettingsExport}
		>
			<Download size={18} aria-hidden="true" />
			<span class="row-name">{openerLabel(t('github.openExport'))}</span>
			<SurfaceChevron />
		</SettingsItemButton>

		<h5 class="settings-label team-title">{t('github.teamLibrary')}</h5>
		<p class="bu-muted settings-description" id="{id}-team">
			{t(libraryActive ? 'github.disconnectLibraryHint' : 'github.teamDescription')}
		</p>
		<SettingsItemButton
			disabled={busy || libraryActive}
			aria-haspopup="dialog"
			aria-describedby="{id}-team"
			onclick={() => {
				problem = '';
				settingUp = true;
			}}
		>
			<Users size={18} aria-hidden="true" />
			<span class="row-name">{openerLabel(t('github.setUpLibrary'))}</span>
			<SurfaceChevron />
		</SettingsItemButton>
		<SettingsItemButton disabled={busy} onclick={() => void signOut()}>
			{t('github.signOut')}
		</SettingsItemButton>
	{:else if !loading}
		<p class="bu-muted settings-description">{t('github.intro')}</p>
		{@render beforeSignIn?.()}
		<SettingsItemButton disabled={busy} onclick={onsignin}>
			<Github size={18} />
			{t('github.connect')}
		</SettingsItemButton>
	{/if}
	{#if loading}
		<p class="bu-muted settings-description" role="status">{t('github.working')}</p>
	{/if}
	{#if problem}
		<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
			<TriangleAlert size={16} aria-hidden="true" /><span>{problem}</span>
		</p>
	{/if}
</section>

{#if settingUp && session}
	<GitHubTeamSetup
		api={session.api}
		bind:connecting
		onclose={() => (settingUp = false)}
		onsignedout={() => {
			settingUp = false;
			session = undefined;
		}}
	/>
{/if}

<style>
	.github {
		display: grid;
		min-inline-size: 0;
		gap: 8px;
	}
	.team-title {
		margin-block-start: 8px;
	}
	.github .bu-notice {
		margin: 0;
		overflow-wrap: anywhere;
	}
</style>
