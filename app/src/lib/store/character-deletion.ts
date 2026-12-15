// Sync intent lives in the workspace transaction with the delete, independently of the restorable Trash snapshot.
export const CHARACTER_DELETION_PREFIX = 'character-deletion:';

export const characterDeletionKey = (projectId: string) => CHARACTER_DELETION_PREFIX + projectId;

export function characterDeletion(projectId: string) {
	return { id: characterDeletionKey(projectId), token: crypto.randomUUID() };
}

export function deletionToken(value: unknown, key: string): string | undefined {
	const record = value as { id?: unknown; token?: unknown } | null;
	return record?.id === key && typeof record.token === 'string' ? record.token : undefined;
}
