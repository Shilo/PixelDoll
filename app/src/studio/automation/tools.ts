import catalog from './catalog.json';
import {
	AgentError,
	checkAbort,
	serial,
	validate,
	type ToolHandler,
	type ToolMetadata,
	type ToolResult
} from './contract.ts';

export type { Json, ToolResult } from './contract.ts';

const metadata = new Map((catalog as ToolMetadata[]).map((tool) => [tool.name, tool]));
const line = serial();

/** Activity polling runs beside the shared Studio operation queue, so it cannot delay another caller's edit. */
export async function callTool(
	name: string,
	args: unknown,
	signal: AbortSignal,
	session?: string,
	clientName?: string
): Promise<ToolResult> {
	checkAbort(signal);
	const tool = metadata.get(name);
	if (!tool)
		throw new AgentError(`No tool "${name}". Use tool discovery for the list.`, 'not_found');
	const raw = args === undefined ? {} : args;
	validate(tool.inputSchema, raw);
	const input = structuredClone(raw) as Record<string, unknown>;
	validate(tool.inputSchema, input);
	if (name === 'get_activity') {
		const { getActivity } = await import('./activity.ts');
		return getActivity(input, signal, session);
	}
	return line(async () => {
		const { freeTools } = await import('./freeTools.ts');
		let handler: ToolHandler | undefined;
		if (Object.hasOwn(freeTools, name)) handler = freeTools[name];
		else {
			const { paidTools }: { paidTools: Record<string, ToolHandler> } =
				await import('./paid/index.ts');
			if (Object.hasOwn(paidTools, name)) handler = paidTools[name];
			else {
				const { reviewActions }: { reviewActions: Record<string, ToolHandler> } =
					await import('./reviewActions.ts');
				if (Object.hasOwn(reviewActions, name)) handler = reviewActions[name];
			}
		}
		if (!handler) throw new AgentError(`"${name}" is unavailable in this build.`, 'unsupported');
		checkAbort(signal);
		return handler(input, signal, session, clientName);
	}, signal);
}
