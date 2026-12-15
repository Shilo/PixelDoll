// Cloud Sync approval for removals, shared by every tool that moves saved work to Trash.
import { get as readStore } from 'svelte/store';
import { message } from '../../lib/message.ts';
import { connectedHint } from '../../lib/sync/connection.ts';
import { AgentError, checkAbort } from './contract.ts';
import { confirmIrreversible } from './paid/approval.ts';

/** Where a removal reaches: this device only, the user's own devices (personal Cloud Sync), or a team library. */
export type SyncReach = 'local' | 'personal' | 'team';

async function syncReach(signal: AbortSignal): Promise<SyncReach> {
	if (!connectedHint()) return 'local';
	const sync = await import('../../lib/sync/client.ts');
	await sync.start();
	checkAbort(signal);
	const { provider } = readStore(sync.cloudSync);
	// Not known yet while connecting: ask, as a team library would need.
	return provider && provider !== 'github' ? 'personal' : 'team';
}

/** A removal stays recoverable in Trash. Under a personal Cloud Sync it reaches only the user's own devices, so it runs;
 *  under a team library it also reaches everyone who uses it, so the user approves it in PixelDoll first, naming
 *  exactly what goes. Returns where the removal was cleared to reach. */
export async function approveSyncedRemoval(
	names: readonly string[],
	clientName: string | undefined,
	signal: AbortSignal
): Promise<SyncReach> {
	const reach = await syncReach(signal);
	if (reach === 'team')
		await confirmIrreversible(
			message('desktop.trashPurpose.synced', {
				names: names.map((name) => `“${name}”`).join(', ')
			}),
			clientName,
			signal,
			'recoverable'
		);
	return reach;
}

/** A removal cleared without Cloud Sync must not reach other devices if Sync connected meanwhile. */
export function requireSyncApproved(reach: SyncReach) {
	if (connectedHint() && reach === 'local')
		throw new AgentError(
			'Cloud Sync connected during this call, so nothing changed. Make the same call again.',
			'not_ready'
		);
}
