import catalog from './catalog.json';
import { AgentError, validate, type ToolMetadata } from './contract.ts';

export type ToolTransport = 'desktop' | 'assistant' | 'webmcp' | 'browser';

type CatalogTool = ToolMetadata & {
	annotations: { desktop?: (typeof catalog)[number]['annotations']['desktop'] };
};

const desktopOnly = new Set([
	'import_local_character',
	'import_assets_from_zip',
	'share_media',
	'preview_library_backup',
	'restore_library_backup',
	'export_library_backup',
	'export_item',
	'export_move'
]);

const needsSession = new Set([
	'request_budget',
	'create_character',
	'create_item',
	'add_move',
	'pose_equipment',
	'create_item_variations',
	'finish_item_variation'
]);

function withoutNativeDelivery({ annotations, ...tool }: CatalogTool): CatalogTool {
	const { desktop: _desktop, ...publicAnnotations } = annotations;
	if (tool.name !== 'export_character') return { ...tool, annotations: publicAnnotations };
	return {
		...tool,
		description: 'Download an editable PixelDoll or engine-specific ZIP.',
		inputSchema: {
			...tool.inputSchema,
			properties: {
				...tool.inputSchema.properties,
				delivery: { type: 'string', enum: ['download'] }
			}
		},
		annotations: publicAnnotations
	};
}

function index(tools: CatalogTool[]) {
	return new Map(tools.map((tool) => [tool.name, tool]));
}

const desktop = catalog as CatalogTool[];
const assistant = desktop.filter(({ name }) => !desktopOnly.has(name)).map(withoutNativeDelivery);
// The console helper cannot borrow a budget from WebMCP. Its registered tools share a tab-scoped session.
const browser = index(assistant.filter(({ name }) => !needsSession.has(name)));
const catalogByTransport = {
	desktop: index(desktop),
	assistant: index(assistant),
	webmcp: index(assistant),
	browser
} satisfies Record<ToolTransport, Map<string, CatalogTool>>;

export function listTools(transport: ToolTransport) {
	return structuredClone([...catalogByTransport[transport].values()]);
}

export function assertToolSupported(transport: ToolTransport, name: string, args?: unknown) {
	const tool = catalogByTransport[transport].get(name);
	if (!tool) {
		if (catalogByTransport.desktop.has(name))
			throw new AgentError(`"${name}" is unavailable on this connection.`, 'unsupported');
		throw new AgentError(`No tool "${name}". Use tool discovery for the list.`, 'not_found');
	}
	if (args !== undefined) validate(tool.inputSchema, args);
	return structuredClone(tool);
}
