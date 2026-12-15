import type { StoredProject } from '../lib/store/project.ts';

type CharacterAppearance = Pick<StoredProject, 'manifest' | 'character'>;

export function characterLooks({ character, manifest }: CharacterAppearance): string | undefined {
	return (
		character?.looks?.trim() ||
		manifest.items.find(({ id }) => id === manifest.rig.baseItem)?.prompt?.trim()
	);
}

export function moveLooks(rec: CharacterAppearance, spec?: { appearance?: string }): string {
	return spec?.appearance ?? (characterLooks(rec) || rec.manifest.name || 'the character');
}
