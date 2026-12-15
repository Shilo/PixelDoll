/** Only protocol files belong to Cloud Sync. Provider folders can also contain files added by their owner. */
const hex = '[0-9a-f]{64}';
const path = new RegExp(
	`^(?:pixeldoll-sync\\.json|devices/[0-9a-f]{32}\\.json|objects/${hex}\\.json\\.gz|` +
		`packs/${hex}\\.(?:zip|json\\.gz)|revs/[a-z0-9-]{1,80}/[1-9][0-9]*\\.${hex}(?:\\.${hex})*\\.json\\.gz)$`
);

export const isSyncFile = (name: string) => path.test(name);
export const SYNC_FOLDERS = ['devices', 'objects', 'packs', 'revs'] as const;
