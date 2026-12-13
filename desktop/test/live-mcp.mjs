import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { until } from './fixture.mjs';

// The MCP client the macOS and Linux live checks (live-install-unix.test.mjs) use to talk to an installed companion.
// It speaks newline-delimited JSON-RPC over the companion's stdio, as AI apps do.

export const callTimeout = 60_000;

/** A JSON-RPC client over the installed companion's stdio, on a protocol with an initialize handshake. */
export async function connect(t, companion, name, { args = [], protocolVersion = '2025-06-18' } = {}) {
	const child = spawn(companion, args, { stdio: ['pipe', 'pipe', 'pipe'] });
	await once(child, 'spawn');
	const messages = [];
	let buffer = '';
	let stderr = '';
	let nextId = 0;
	child.stdout.setEncoding('utf8');
	child.stdout.on('data', (chunk) => {
		buffer += chunk;
		for (let end; (end = buffer.indexOf('\n')) >= 0; ) {
			const line = buffer.slice(0, end).trim();
			buffer = buffer.slice(end + 1);
			if (line) messages.push(JSON.parse(line));
		}
	});
	child.stderr.setEncoding('utf8');
	child.stderr.on('data', (chunk) => (stderr += chunk));
	const close = async () => {
		if (child.exitCode !== null || child.signalCode !== null) return;
		const exited = once(child, 'exit');
		child.stdin.end();
		const timer = setTimeout(() => child.kill(), 5000);
		await exited;
		clearTimeout(timer);
	};
	t.after(close);
	/** The whole JSON-RPC reply, `result` or `error`. */
	const request = async (method, params = {}, timeout = callTimeout) => {
		const id = ++nextId;
		child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
		return until(`${name}: ${method}`, () => {
			if (child.exitCode !== null) throw new Error(`${name}: the companion exited. ${stderr.trim()}`);
			return messages.find((message) => message.id === id && !message.method);
		}, timeout);
	};
	const initialized = await request('initialize', {
		protocolVersion, capabilities: {}, clientInfo: { name, version: '1.0.0' }
	});
	assert(initialized.result, JSON.stringify(initialized));
	child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
	/** Every tool of the list, across its pages. */
	const tools = async () => {
		const listed = [];
		for (let cursor; ; ) {
			const reply = await request('tools/list', cursor ? { cursor } : {});
			assert(reply.result, `${name}: tools/list ${JSON.stringify(reply.error)}`);
			listed.push(...reply.result.tools);
			cursor = reply.result.nextCursor;
			if (!cursor) return listed;
		}
	};
	/** A tool call's result. A JSON-RPC error fails; a tool error is returned for the caller to read. */
	const call = async (tool, args = {}) => {
		const reply = await request('tools/call', { name: tool, arguments: args });
		assert(reply.result, `${name}: ${tool} ${JSON.stringify(reply.error)}`);
		return reply.result;
	};
	return { initialize: initialized.result, request, tools, call, close, child };
}

export const names = (tools) => tools.map(({ name }) => name).sort();
