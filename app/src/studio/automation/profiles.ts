/** The profiles the site defines. The shell keeps no list of its own: it builds one listing per profile a tool lists,
 *  and a name it does not find lists the default. Small on purpose, so Settings can import it without the catalog. */
export const TOOL_PROFILES = ['full', 'compact'] as const;
export type ToolProfile = (typeof TOOL_PROFILES)[number];

/** The profile a desktop call names, when this site defines it. The broker resolves names against this catalog, so an
 *  unknown one means a mismatch, and the caller's default applies. */
export function toolProfile(name: string | undefined): ToolProfile | undefined {
	return TOOL_PROFILES.find((profile) => profile === name);
}
