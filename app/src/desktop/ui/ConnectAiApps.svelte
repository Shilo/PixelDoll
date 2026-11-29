<script lang="ts">
	import { tick } from 'svelte';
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
	let disconnectErrors = $state.raw<ClientRow[]>([]);
	let retryConnect = $state(false);
	let updated = $state(false);
	let accessEnabled = $state<boolean | null>(null);
	let disconnectedHere = $state(false);
	let copying = $state<string | null>(null);
	let copyFeedback = $state.raw<CopyFeedback>();
	const working = $derived(pending !== null || copying !== null);
	const hasConnected = $derived(clients.some((client) => client.status === 'connected'));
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
			(hasConnected && accessEnabled === false)
	);
	const canDisconnect = $derived(
		accessEnabled === true ||
			hasConnected ||
			disconnectErrors.length > 0 ||
			failed === 'disconnect' ||
			clients.some(
				(client) =>
					client.detailCode === 'launcher_changed' ||
					client.detailCode === 'previous_profile_registered'
			)
	);

	function clientName(client: ClientRow) {
		const label = clientLabels[client.id];
		return label ? text(label) : client.name;
	}

	function problem(client: ClientRow) {
		const detail = client.detailCode && details[client.detailCode];
		return text(detail || (client.status === 'conflict' ? 'conflictHelp' : 'errorHelp'));
	}

	async function detectClients() {
		const detected = await invoke<ClientRow[]>(operations.scan.command);
		if (detected.some((client) => client.id === 'registration'))
			throw new Error('Detection failed');
		return detected;
	}

	async function run(operation: Operation) {
		if (working) return;
		const focused = document.activeElement;
		pending = operation;
		failed = null;
		updated = false;
		if (operation !== 'connect') copyFeedback = undefined;
		try {
			if (operation === 'scan') {
				accessEnabled = await invoke<boolean>('desktop_enabled');
				clients = await detectClients();
				return;
			}

			if (operation === 'disconnect') {
				const { revokeAllPaidSessions } = await import('../../studio/automation/paid/index.ts');
				revokeAllPaidSessions();
			}
			const outcomes = await invoke<ClientRow[]>(operations[operation].command);
			accessEnabled = operation === 'connect';
			disconnectedHere = operation === 'disconnect';
			if (outcomes.some((client) => client.id === 'registration')) failed = operation;
			if (operation === 'disconnect') {
				retryConnect = false;
				if (!failed) {
					// Disconnect reports only owned entries, including entries from former profiles.
					disconnectErrors = outcomes.filter(
						(client) => client.status === 'conflict' || client.status === 'error'
					);
				}
				try {
					clients = await detectClients();
				} catch {
					failed ??= 'scan';
				}
			} else if (!failed) {
				clients = outcomes;
				retryConnect = outcomes.some((client) => client.status === 'error');
			}
			updated = !failed && (operation === 'connect' || disconnectErrors.length === 0);
		} catch {
			failed = operation;
		} finally {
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
		try {
			const setup = await invoke<string | null>('desktop_setup', { clientId });
			if (!setup) {
				copyFeedback = { id: rowKey, kind: 'setupFailed' };
				return;
			}
			accessEnabled = true;
			disconnectedHere = false;
			try {
				await navigator.clipboard.writeText(setup);
				copyFeedback = { id: rowKey, kind: 'copied' };
			} catch {
				copyFeedback = { id: rowKey, kind: 'copyFailed', setup };
			}
		} catch {
			copyFeedback = { id: rowKey, kind: 'setupFailed' };
		} finally {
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
		locked={pending !== null && pending !== 'scan'}
		onclose={() => (open = false)}
	>
		<div class="connections">
			<p class="bu-muted" tabindex="-1" id={introId}>{text('intro')}</p>
			{#if clients.length}
				<ul role="list" aria-busy={pending !== null}>
					{#each clientRows as { client, rowKey } (rowKey)}
						{@const name = clientName(client)}
						{@const labelId = `${rowId}-${rowKey}`}
						{@const setupUnavailable = client.detailCode === 'unverified_dialect'}
						<li>
							<div class="client">
								<div class="client-label">
									<strong id={labelId}>{name}</strong>
									<span
										class="bu-badge"
										data-tone={client.status === 'connected' && accessEnabled !== false
											? 'success'
											: client.status === 'conflict' || client.status === 'error'
												? 'warning'
												: undefined}
										>{text(
											setupUnavailable
												? 'setupUnavailable'
												: client.status === 'connected' && accessEnabled === false
													? 'connectedDisabled'
													: client.status
										)}</span
									>
								</div>
								{#if client.status === 'manual' && !setupUnavailable}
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
			{:else if !pending && !failed}
				<p class="bu-muted">{text('empty')}</p>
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

			{#if disconnectedHere && !accessEnabled}
				<p class="bu-muted" role="status">{text('manualRemoval')}</p>
			{/if}

			{#if failed}
				<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
					<TriangleAlert size={16} aria-hidden="true" />
					<span>{text(operations[failed].error)}</span>
				</p>
			{/if}
			<p class={pending === 'scan' ? 'bu-muted' : 'bu-sr'} role="status">
				{pending ? text(operations[pending].pending) : updated ? text('updated') : ''}
			</p>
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
