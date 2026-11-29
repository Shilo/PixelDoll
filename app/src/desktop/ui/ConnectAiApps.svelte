<script lang="ts">
	import { tick } from 'svelte';
	import { formatNumber } from 'svelte-whisper';
	import Plug from '@lucide/svelte/icons/plug';
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import { Copy, TriangleAlert } from '../../studio/icons.ts';
	import SettingsItemButton from '../../studio/SettingsItemButton.svelte';
	import Sheet from '../../studio/Sheet.svelte';
	import SurfaceChevron from '../../studio/SurfaceChevron.svelte';
	import { invoke } from '../native.ts';

	type ClientRow = {
		id: string;
		name: string;
		status: 'ready' | 'connected' | 'manual' | 'conflict' | 'error';
		detailCode?: string;
	};
	type Operation = 'scan' | 'connect' | 'disconnect';
	type RegistrationResult = { registered: number; total: number };
	type CopyFeedback =
		| { id: string; kind: 'copied' | 'setupFailed' }
		| {
				id: string;
				kind: 'copyFailed';
				setup: string;
		  };

	const operations = {
		scan: { command: 'desktop_clients', pending: 'scanning', error: 'scanFailed' },
		connect: { command: 'desktop_connect', pending: 'connecting', error: 'connectFailed' },
		disconnect: {
			command: 'desktop_disconnect',
			pending: 'disconnecting',
			error: 'disconnectFailed'
		}
	} as const;
	const clientLabels: Partial<Record<string, Parameters<typeof text>[0]>> = {
		codex: 'codexLabel',
		't3-claude': 't3ClaudeLabel',
		't3-codex': 't3CodexLabel',
		'vscode-native': 'vsCodeCopilotLabel',
		'vscode-legacy': 'vsCodeLocalLabel'
	};
	const details: Partial<Record<string, Parameters<typeof text>[0]>> = {
		malformed_config: 'invalidConfigHelp',
		invalid_section: 'invalidConfigHelp',
		duplicate_key: 'invalidConfigHelp',
		entry_changed: 'changedEntryHelp',
		entry_layout_changed: 'changedEntryHelp',
		entry_not_owned: 'conflictHelp',
		config_changed: 'changedEntryHelp',
		launcher_changed: 'changedEntryHelp'
	};

	let { disabled = false }: { disabled?: boolean } = $props();
	const rowId = $props.id();
	const introId = `${rowId}-intro`;
	let open = $state(false);
	let clients = $state.raw<ClientRow[]>([]);
	let pending = $state<Operation | null>(null);
	let failed = $state<Operation | null>(null);
	let connectProblems = $state.raw<ClientRow[]>([]);
	let disconnectErrors = $state.raw<ClientRow[]>([]);
	let retryConnect = $state(false);
	let registrationResult = $state<RegistrationResult | null>(null);
	let scanComplete = $state(false);
	let accessEnabled = $state<boolean | null>(null);
	let disconnectedHere = $state(false);
	let copying = $state<string | null>(null);
	let copyFeedback = $state.raw<CopyFeedback>();
	const working = $derived(pending !== null || copying !== null);
	const hasRegistered = $derived(clients.some((client) => client.status === 'connected'));
	const hasManualSetup = $derived(clients.some(canCopySetup));
	const emptyScan = $derived(scanComplete && clients.length === 0);
	const unlistedConnectProblems = $derived(
		connectProblems.filter(
			(problem) =>
				!clients.some(
					(client) =>
						client.id === problem.id &&
						client.status === problem.status &&
						client.detailCode === problem.detailCode
				)
		)
	);
	const clientRows = $derived.by(() => {
		const occurrences: Record<string, number> = {};
		return clients.map((client) => {
			// A former profile can remain eligible for cleanup under the same client ID.
			const occurrence = (occurrences[client.id] ?? 0) + 1;
			occurrences[client.id] = occurrence;
			return { client, rowKey: `${client.id}-${occurrence}` };
		});
	});
	const canConnect = $derived(
		retryConnect ||
			clients.some((client) => client.status === 'ready') ||
			(hasRegistered && accessEnabled !== true)
	);
	const canDisconnect = $derived(
		accessEnabled !== false ||
			hasRegistered ||
			disconnectErrors.length > 0 ||
			failed === 'disconnect' ||
			clients.some(
				(client) =>
					client.detailCode === 'launcher_changed' ||
					client.detailCode === 'previous_profile_registered'
			)
	);

	function canCopySetup(client: ClientRow) {
		return client.status === 'manual' && client.detailCode !== 'previous_profile_registered';
	}

	function clientName(client: ClientRow) {
		const label = clientLabels[client.id];
		return label ? text(label) : client.name;
	}

	function problem(client: ClientRow) {
		const detail = client.detailCode && details[client.detailCode];
		return text(detail || (client.status === 'conflict' ? 'conflictHelp' : 'errorHelp'));
	}

	async function refreshAccess() {
		try {
			accessEnabled = await invoke<boolean>('desktop_enabled');
		} catch {
			accessEnabled = null;
		}
	}

	async function refreshClients() {
		try {
			const detected = await invoke<ClientRow[]>(operations.scan.command);
			if (detected.some((client) => client.id === 'registration'))
				throw new Error('Detection failed');
			clients = detected;
			scanComplete = true;
		} catch {
			clients = [];
			scanComplete = false;
			failed ??= 'scan';
		}
	}

	async function run(operation: Operation) {
		if (working) return;
		const focused = document.activeElement;
		pending = operation;
		failed = null;
		connectProblems = [];
		registrationResult = null;
		copyFeedback = undefined;
		try {
			if (operation === 'scan') return;

			if (operation === 'disconnect') {
				const { revokeAllPaidSessions } = await import('../../studio/automation/paid/index.ts');
				revokeAllPaidSessions();
			}
			const outcomes = await invoke<ClientRow[]>(operations[operation].command);
			if (outcomes.some((client) => client.id === 'registration')) {
				failed = operation;
				return;
			}
			if (operation === 'disconnect') {
				retryConnect = false;
				// Disconnect reports only owned entries, including entries from former profiles.
				disconnectErrors = outcomes.filter((client) => client.status !== 'ready');
			} else {
				clients = outcomes;
				scanComplete = true;
				connectProblems = outcomes.filter(
					(client) => client.status === 'conflict' || client.status === 'error'
				);
				retryConnect = connectProblems.some((client) => client.status === 'error');
				registrationResult = {
					registered: outcomes.filter((client) => client.status === 'connected').length,
					total: outcomes.length
				};
			}
		} catch {
			failed = operation;
		} finally {
			await refreshAccess();
			if (operation !== 'connect' || failed || connectProblems.length) await refreshClients();
			if (operation === 'disconnect') disconnectedHere = accessEnabled === false;
			else if (accessEnabled === true) disconnectedHere = false;
			pending = null;
			await tick();
			if (focused && !focused.isConnected && open && document.activeElement === document.body)
				document.getElementById(introId)?.focus({ preventScroll: true });
		}
	}

	function show() {
		open = true;
		void run('scan');
	}

	async function copySetup(clientId: string, rowKey: string) {
		if (working) return;
		copying = rowKey;
		copyFeedback = undefined;
		registrationResult = null;
		try {
			const setup = await invoke<string>('desktop_setup', { clientId });
			try {
				await navigator.clipboard.writeText(setup);
				copyFeedback = { id: rowKey, kind: 'copied' };
			} catch {
				copyFeedback = { id: rowKey, kind: 'copyFailed', setup };
			}
		} catch {
			copyFeedback = { id: rowKey, kind: 'setupFailed' };
		} finally {
			await refreshAccess();
			if (accessEnabled === true) disconnectedHere = false;
			copying = null;
		}
	}
</script>

<SettingsItemButton data-setting="connect-ai-apps" aria-haspopup="dialog" {disabled} onclick={show}>
	<Plug size={18} aria-hidden="true" />
	<span>{text('title')}</span>
	<SurfaceChevron />
</SettingsItemButton>

{#if open}
	<Sheet
		title={text('title')}
		overlay
		locked={working && pending !== 'scan'}
		onclose={() => (open = false)}
	>
		<div class="connections">
			<p class="bu-muted" tabindex="-1" id={introId}>{text('intro')}</p>
			<p class={accessEnabled === null && pending === 'scan' ? 'bu-sr' : undefined} role="status">
				{#if accessEnabled !== null || pending !== 'scan'}
					<strong
						>{text(
							accessEnabled === null ? 'accessUnknown' : accessEnabled ? 'accessOn' : 'accessOff'
						)}</strong
					>
				{/if}
			</p>
			<div class={pending || registrationResult || emptyScan ? 'bu-muted' : 'bu-sr'} role="status">
				{#if pending}
					<p>{text(operations[pending].pending)}</p>
				{:else}
					{#if registrationResult}
						<p>
							{#if registrationResult.registered === 0}
								{text('registeredNone')}
							{:else if registrationResult.registered === registrationResult.total}
								{text('registeredAll')}
							{:else}
								{text('registeredSome', {
									registered: formatNumber(registrationResult.registered),
									total: formatNumber(registrationResult.total)
								})}
							{/if}
						</p>
					{/if}
					{#if emptyScan}
						<p>{text('empty')}</p>
					{/if}
				{/if}
			</div>
			{#if hasRegistered && accessEnabled === true}
				<p class="bu-muted">{text('reloadApps')}</p>
			{/if}
			{#if hasManualSetup}
				<p class="bu-muted">{text('manualSetupHelp')}</p>
			{/if}
			{#if clients.length}
				<ul role="list" aria-busy={pending !== null}>
					{#each clientRows as { client, rowKey } (rowKey)}
						{@const name = clientName(client)}
						{@const labelId = `${rowId}-${rowKey}`}
						{@const previousProfile = client.detailCode === 'previous_profile_registered'}
						<li>
							<div class="client">
								<div class="client-label">
									<strong id={labelId}>{name}</strong>
									<span
										class="bu-badge"
										data-tone={client.status === 'conflict' || client.status === 'error'
											? 'warning'
											: undefined}
										>{text(
											previousProfile
												? 'registeredInPreviousProfile'
												: client.status === 'connected'
													? 'registered'
													: client.status
										)}</span
									>
								</div>
								{#if canCopySetup(client)}
									<button
										type="button"
										class="bu-btn"
										aria-disabled={working}
										aria-labelledby="{labelId}-copy {labelId}"
										aria-describedby={introId}
										onclick={() => copySetup(client.id, rowKey)}
									>
										<Copy size={16} aria-hidden="true" />
										<span id="{labelId}-copy"
											>{copying === rowKey
												? text('copying')
												: text(accessEnabled === true ? 'copySetup' : 'enableAndCopySetup')}</span
										>
									</button>
								{/if}
							</div>
							{#if client.status === 'conflict' || client.status === 'error'}
								<p class="bu-notice" data-size="compact" data-tone="warning">
									<TriangleAlert size={16} aria-hidden="true" />
									<span>{problem(client)}</span>
								</p>
							{/if}
							{#if copyFeedback?.id === rowKey}
								<p class="bu-muted" role="status">{text(copyFeedback.kind, { app: name })}</p>
								{#if copyFeedback.kind === 'copyFailed'}
									<textarea
										class="bu-input setup"
										aria-label={text('setupText', { app: name })}
										dir="ltr"
										readonly
										rows="4"
										spellcheck="false"
										value={copyFeedback.setup}></textarea>
								{/if}
							{/if}
						</li>
					{/each}
				</ul>
			{/if}

			{#if unlistedConnectProblems.length}
				<div role="alert">
					{#each unlistedConnectProblems as client, index (`${client.id}-${index}`)}
						<p class="bu-notice" data-size="compact" data-tone="warning">
							<TriangleAlert size={16} aria-hidden="true" />
							<span><strong>{clientName(client)}</strong> {problem(client)}</span>
						</p>
					{/each}
				</div>
			{/if}

			{#if disconnectErrors.length}
				<div role="alert">
					{#each disconnectErrors as client, index (`${client.id}-${index}`)}
						<p class="bu-notice" data-size="compact" data-tone="warning">
							<TriangleAlert size={16} aria-hidden="true" />
							<span>{text('removalFailed', { app: clientName(client) })} {problem(client)}</span>
						</p>
					{/each}
				</div>
			{/if}

			{#if disconnectedHere && accessEnabled === false}
				<p class="bu-muted">{text('manualRemoval')}</p>
			{/if}

			{#if failed}
				<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
					<TriangleAlert size={16} aria-hidden="true" />
					<span>{text(operations[failed].error)}</span>
				</p>
			{/if}
		</div>
		{#snippet footer()}
			<button type="button" class="bu-btn" aria-disabled={working} onclick={() => run('scan')}>
				{text('scan')}
			</button>
			{#if canDisconnect}
				<button
					type="button"
					class="bu-btn"
					aria-disabled={working}
					onclick={() => run('disconnect')}
				>
					{pending === 'disconnect' ? text('disconnecting') : text('disconnect')}
				</button>
			{/if}
			{#if canConnect}
				<button
					type="button"
					class="bu-btn"
					data-variant="primary"
					aria-disabled={working}
					aria-describedby={introId}
					onclick={() => run('connect')}
				>
					{pending === 'connect' ? text('connecting') : text('connect')}
				</button>
			{/if}
		{/snippet}
	</Sheet>
{/if}

<style>
	.connections {
		display: grid;
		gap: var(--bu-space-3);
	}
	p {
		margin: 0;
	}
	ul {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
		gap: var(--bu-space-2);
		padding-block: var(--bu-space-2);
	}
	li + li {
		border-block-start: 1px solid var(--bu-line);
	}
	.client {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--bu-space-2);
	}
	.client-label {
		display: grid;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.setup {
		width: 100%;
	}
	.bu-btn {
		height: auto;
		min-height: 40px;
		white-space: normal;
	}
</style>
