// Cloud Sync approval for removals, shared by every tool that moves saved work to Trash.
import { message } from '../../lib/message.ts';
import { connectedHint } from '../../lib/sync/connection.ts';
import { AgentError } from './contract.ts';
import { confirmIrreversible } from './paid/approval.ts';

/** While Cloud Sync is connected a removal also reaches the user's other devices (a character's writes a cloud deletion),
 *  so the user approves it in PixelDoll first, naming exactly what goes. Returns whether they did. */
export async function approveSyncedRemoval(
	names: readonly string[],
	clientName: string | undefined,
	signal: AbortSignal
) {
	if (!connectedHint()) return false;
	await confirmIrreversible(
		message('desktop.trashPurpose.synced', { names: names.map((name) => `“${name}”`).join(', ') }),
		clientName,
		signal
	);
	return true;
}

/** A removal approved without Cloud Sync must not reach other devices if Sync connected meanwhile. */
export function requireSyncApproved(approved: boolean) {
	if (connectedHint() && !approved)
		throw new AgentError(
			'Cloud Sync connected during this call, so nothing changed. Make the same call again: PixelDoll asks the user to approve it.',
			'not_ready'
		);
}
