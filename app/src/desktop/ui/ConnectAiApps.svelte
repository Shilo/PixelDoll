<script lang="ts">
	import { onMount } from 'svelte';
	import { t } from 'svelte-whisper/svelte';
	import { Copy } from '../../studio/icons.ts';
	import PromptLine from '../../studio/PromptLine.svelte';
	import SettingsItemToggle from '../../studio/SettingsItemToggle.svelte';
	import SurfaceChevron from '../../studio/SurfaceChevron.svelte';
	import { invoke, listenDesktop } from '../native.ts';

	type ClientRow = {
		id: string;
		name: string;
		status: 'ready' | 'connected' | 'manual' | 'conflict' | 'error';
		managed: boolean;
		detailCode?: string;
	};
	type Outcome = ClientRow & { changed: boolean };
	type Group = { name: string; ids: string[]; rows: ClientRow[] };
	const families = [
		{ name: 'T3 Code', ids: ['t3-native', 't3-claude', 't3-codex'] },
		{ name: 'OpenCode', ids: ['opencode-v2', 'opencode-v1'] },
		{ name: 'VS Code', ids: ['vscode-native', 'vscode-legacy'] }
	];
	const manualApps = [
		{ name: 'Claude Desktop', ids: ['claude-desktop'] },
		...families,
		{ name: 'Windsurf', ids: ['windsurf'] },
		{ name: 'Devin Desktop', ids: ['devin'] }
	];
	const labels = {
		codex: 'desktop.codexLabel',
		't3-claude': 'desktop.t3ClaudeLabel',
		't3-codex': 'desktop.t3CodexLabel',
		'vscode-native': 'desktop.vsCodeCopilotLabel',
		'vscode-legacy': 'desktop.vsCodeLocalLabel'
	} as const;
	const setupFiles: Record<string, string> = {
		'claude-desktop': 'claude_desktop_config.json',
		't3-claude': '.claude.json',
		't3-codex': '.codex/config.toml',
		'opencode-v1': 'opencode.json / opencode.jsonc',
		'opencode-v2': 'opencode.json / opencode.jsonc',
		'vscode-native': '.copilot/mcp-config.json',
		'vscode-legacy': 'mcp.json',
		windsurf: 'mcp_config.json',
		devin: 'mcp_config.json'
	};
	const details: Partial<Record<string, Parameters<typeof t>[0]>> = {
		malformed_config: 'desktop.invalidConfigHelp',
		invalid_section: 'desktop.invalidConfigHelp',
		duplicate_key: 'desktop.invalidConfigHelp',
		entry_changed: 'desktop.changedEntryHelp',
		entry_layout_changed: 'desktop.changedEntryHelp',
		entry_not_owned: 'desktop.conflictHelp',
		config_changed: 'desktop.changedEntryHelp',
		launcher_changed: 'desktop.changedEntryHelp'
	};

	let {
		disabled = false,
		connectionAvailable
	}: { disabled?: boolean; connectionAvailable: boolean } = $props();
	const uid = $props.id();
	let clients = $state.raw<ClientRow[]>([]);
	let access = $state<boolean | null>(null);
	let loaded = $state(false);
	let scanFailed = $state(false);
	let operation = $state(false);
	type Notice = { message: string; warning?: boolean; app?: string };
	let notice = $state<Notice>();
	let scan: Promise<void> | undefined;
	let guide = $state<{ group: string; client: string; setup?: string; feedback?: string }>();

	const detected = $derived.by(() => {
		const groups = new Map<string, Group>();
		for (const row of clients) {
			const family = families.find(({ ids }) => ids.includes(row.id));
			const name = family?.name ?? (row.id === 'codex' ? t('desktop.codexLabel') : row.name);
			let group = groups.get(name);
			if (!group) {
				group = { name, ids: family?.ids ?? [row.id], rows: [] };
				groups.set(name, group);
			}
			group.rows.push(row);
		}
		// Removing a previous profile can make the app disappear from discovery.
		if (notice?.app && !groups.has(notice.app))
			groups.set(notice.app, { name: notice.app, ids: [], rows: [] });
		return [...groups.values()];
	});
	const other = $derived(
		manualApps.filter((app) => !detected.some(({ name }) => name === app.name))
	);
	const busy = $derived(disabled || operation);

	let accessRevision = 0;
	function refresh() {
		if (scan) return scan;
		const revision = accessRevision;
		scan = Promise.allSettled([
			invoke<boolean>('desktop_enabled'),
			invoke<ClientRow[]>('desktop_clients')
		])
			.then(([enabled, rows]) => {
				if (revision === accessRevision)
					access = enabled.status === 'fulfilled' ? enabled.value : null;
				if (rows.status === 'fulfilled' && !rows.value.some(({ id }) => id === 'registration')) {
					clients = rows.value;
					loaded = true;
					scanFailed = false;
				} else scanFailed = true;
			})
			.finally(() => (scan = undefined));
		return scan;
	}

	function regainFocus() {
		if (!operation) void refresh();
	}

	onMount(() => {
		const listener = listenDesktop<boolean>('pixeldoll-ai-access-changed', (enabled) => {
			accessRevision++;
			access = enabled;
		}).catch((error) => console.warn('PixelDoll could not listen for AI access changes.', error));
		void refresh();
		return () => void listener.then((unlisten) => unlisten?.());
	});

	async function setAccess(enabled: boolean) {
		if (busy || access === null || access === enabled || (enabled && !connectionAvailable)) return;
		operation = true;
		try {
			await scan;
			const revision = accessRevision;
			await invoke('desktop_set_enabled', { enabled });
			if (revision === accessRevision) access = enabled;
			notice = undefined;
		} catch {
			notice = { message: t('desktop.accessChangeFailed'), warning: true };
			await refresh();
		} finally {
			operation = false;
		}
	}

	function issue(row: ClientRow) {
		const key = row.detailCode && details[row.detailCode];
		return t(key || (row.status === 'conflict' ? 'desktop.conflictHelp' : 'desktop.errorHelp'));
	}

	async function register(row: ClientRow, name: string, add: boolean) {
		if (busy) return;
		operation = true;
		try {
			await scan;
			const result = await invoke<Outcome>('desktop_register_client', { clientId: row.id, add });
			if ((add && result.status === 'connected') || (!add && result.status === 'ready')) {
				notice = {
					app: name,
					message: t(add ? 'desktop.addedAppHelp' : 'desktop.removedAppHelp', { app: name })
				};
			} else notice = { app: name, message: issue(result), warning: true };
		} catch (error) {
			notice = {
				app: name,
				message:
					error === 'access_enable_failed'
						? t('desktop.accessChangeFailed')
						: t(add ? 'desktop.addAppFailed' : 'desktop.removalFailed', { app: name }),
				warning: true
			};
		} finally {
			await refresh();
			operation = false;
		}
	}

	function variantName(group: Group, id: string) {
		const key = labels[id as keyof typeof labels];
		return key
			? t(key)
			: (group.rows.find((row) => row.id === id)?.name ??
					(id.startsWith('opencode-') ? `OpenCode ${id.slice(9)}` : group.name));
	}

	async function loadGuide(group: Group, client: string) {
		if (busy) return;
		guide = { group: group.name, client };
		try {
			const setup = await invoke<string>('desktop_setup', { clientId: client });
			if (guide?.group === group.name && guide.client === client) guide.setup = setup;
		} catch {
			if (guide?.group === group.name && guide.client === client)
				guide.feedback = t('desktop.setupFailed', { app: group.name });
		}
	}

	async function copyGuide(app: string) {
		const target = guide;
		if (!target?.setup) return;
		try {
			await navigator.clipboard.writeText(target.setup);
			target.feedback = t('desktop.copied', { app });
		} catch {
			target.feedback = t('desktop.copyFailed', { app });
		}
	}
</script>

<svelte:window onfocus={regainFocus} />

<div class="ai-settings" data-setting="connect-ai-apps" tabindex="-1">
	<div>
		<SettingsItemToggle
			checked={access === true}
			disabled={busy || access === null || (!connectionAvailable && access === false)}
			aria-describedby="{uid}-access-help"
			onchange={(event) => {
				const input = event.currentTarget;
				const enabled = input.checked;
				input.checked = access === true;
				void setAccess(enabled);
			}}
		>
			<strong>{t('desktop.allowAiAccess')}</strong>
		</SettingsItemToggle>
		<p class="bu-muted" id="{uid}-access-help">{t('desktop.aiAccessHelp')}</p>
		{@render feedback(notice?.app ? undefined : notice)}
		{#if access === null && (loaded || scanFailed)}
			<p class="bu-muted" role="status">{t('desktop.accessUnknown')}</p>
		{/if}
		<details class="disclosure bu-details">
			<summary>{t('desktop.whatAccessAllows')}<SurfaceChevron /></summary>
			<p class="bu-muted">{t('desktop.aiAccessDetails')}</p>
		</details>
	</div>

	<section aria-labelledby="{uid}-apps">
		<h4 id="{uid}-apps" class="settings-label">{t('desktop.appsOnDevice')}</h4>
		{#if scanFailed}
			<p class="bu-muted" role="status">{t('desktop.scanFailed')}</p>
		{:else if !loaded}
			<p class="bu-muted" role="status">{t('desktop.scanning')}</p>
		{:else if !detected.length}
			<p class="bu-muted">{t('desktop.noDetectedApps')}</p>
		{/if}
		{#if detected.length}
			<ul class="app-list" role="list">
				{#each detected as group (group.name)}
					{@render appRow(group)}
				{/each}
			</ul>
		{/if}
		{#if other.length}
			<details class="disclosure bu-details">
				<summary>{t('desktop.otherAiApps')}<SurfaceChevron /></summary>
				<ul class="app-list" role="list">
					{#each other as app (app.name)}
						{@render appRow({ ...app, rows: [] })}
					{/each}
				</ul>
			</details>
		{/if}
	</section>
	{#if connectionAvailable && access === true}
		<div class="first-prompt">
			<p class="small"><strong>{t('aiApps.firstPrompt')}</strong></p>
			<PromptLine text={t('aiApps.prompt')} />
		</div>
	{/if}
</div>

{#snippet feedback(result: Notice | undefined)}
	<div class="result" role="status">
		{#if result}
			<p class="bu-notice" data-size="compact" data-tone={result.warning ? 'warning' : undefined}>
				{result.message}
			</p>
		{/if}
	</div>
{/snippet}

{#snippet appRow(group: Group)}
	{@const row =
		group.rows.find((client) => client.managed) ??
		group.rows.find((client) => client.status === 'ready')}
	{@const problem = group.rows.find(
		(client) => client.status === 'conflict' || client.status === 'error'
	)}
	{@const prepared =
		row?.status === 'connected' || row?.detailCode === 'previous_profile_registered'}
	<li class="app-row" data-ai-app={group.name}>
		<div class="app-line">
			<div>
				<strong>{group.name}</strong>
				{#if prepared}
					<p class="bu-muted">
						{t(
							row?.detailCode === 'previous_profile_registered'
								? 'desktop.registeredInPreviousProfile'
								: 'desktop.appAdded'
						)}
						{#if access === false}
							· {t('desktop.aiAccessOff')}{/if}
					</p>
				{/if}
			</div>
			{#if row}
				<button
					type="button"
					class="bu-btn"
					aria-label={t(row.managed ? 'desktop.removeNamedApp' : 'desktop.addNamedApp', {
						app: group.name
					})}
					aria-disabled={busy}
					onclick={() => register(row, group.name, !row.managed)}
					>{t(row.managed ? 'desktop.removeApp' : 'desktop.addApp')}</button
				>
			{:else if group.ids.length}
				<button
					type="button"
					class="bu-btn"
					aria-label={t('desktop.setUpNamedApp', { app: group.name })}
					aria-expanded={guide?.group === group.name}
					aria-disabled={busy}
					onclick={() => {
						if (busy) return;
						if (guide?.group === group.name) guide = undefined;
						else void loadGuide(group, group.ids[0]);
					}}
				>
					{t('desktop.setUpApp')}<SurfaceChevron />
				</button>
			{/if}
		</div>
		{@render feedback(notice?.app === group.name ? notice : undefined)}
		{#if problem}<p class="bu-muted">{issue(problem)}</p>{/if}
		{#if guide?.group === group.name}
			<div class="manual-guide">
				{#if group.ids.length > 1}
					<label>
						<span>{t('desktop.setupVariant')}</span>
						<select
							class="bu-input"
							value={guide.client}
							onchange={(event) => loadGuide(group, event.currentTarget.value)}
						>
							{#each group.ids as id (id)}
								<option value={id}>{variantName(group, id)}</option>
							{/each}
						</select>
					</label>
				{/if}
				<p class="bu-muted">
					{setupFiles[guide.client]
						? t('desktop.setupInFile', { file: setupFiles[guide.client] })
						: t('desktop.setupInSettings', { app: group.name })}
				</p>
				{#if guide.setup}
					<textarea
						class="bu-input setup"
						aria-label={t('desktop.setupText', { app: group.name })}
						rows="5"
						readonly
						value={guide.setup}></textarea>
					<button type="button" class="bu-btn" onclick={() => copyGuide(group.name)}>
						<Copy size={16} aria-hidden="true" />
						{t('desktop.copySetup')}
					</button>
					<p class="bu-muted">{t('desktop.addedAppHelp', { app: group.name })}</p>
				{:else if !guide.feedback}
					<p class="bu-muted" role="status">{t('desktop.loadingSetup')}</p>
				{/if}
				{#if guide.feedback}<p class="bu-muted" role="status">{guide.feedback}</p>{/if}
			</div>
		{/if}
	</li>
{/snippet}

<style>
	.ai-settings {
		display: grid;
		gap: 1.25rem;
	}
	.first-prompt {
		display: grid;
		gap: var(--bu-space-2);
	}
	.settings-label,
	p,
	ul {
		margin: 0;
	}
	.settings-label {
		margin-block-end: 0.5rem;
	}
	.disclosure {
		margin-block-start: 0.5rem;
	}
	summary {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		list-style: none;
		cursor: pointer;
		padding-block: 0.55rem;
	}
	.disclosure[open] > summary :global(svg[data-surface-chevron]),
	button[aria-expanded='true'] :global(svg[data-surface-chevron]) {
		transform: rotate(90deg);
	}
	.result > p {
		margin-block-start: 0.5rem;
	}
	.app-list {
		list-style: none;
		padding: 0;
	}
	.app-row {
		padding-block: 0.65rem;
	}
	.app-row + .app-row {
		border-block-start: 1px solid var(--bu-line);
	}
	.app-line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.75rem;
		justify-content: space-between;
	}
	.app-line > div {
		min-inline-size: 0;
		overflow-wrap: anywhere;
	}
	.app-row > p {
		margin-block-start: 0.5rem;
	}
	.manual-guide {
		display: grid;
		justify-items: start;
		gap: 0.65rem;
		margin-block-start: 0.75rem;
	}
	.manual-guide label {
		display: grid;
		gap: 0.35rem;
		max-inline-size: 100%;
	}
	.setup {
		inline-size: 100%;
		font-family: monospace;
	}
</style>
