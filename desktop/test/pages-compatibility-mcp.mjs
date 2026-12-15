import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { preview } from '../../app/node_modules/vite/dist/node/index.js';

const { BASELINE_COMPANION, BASELINE_VERSION, BASELINE_TLS_PFX, BASELINE_TLS_PASSWORD } = process.env;
const app = new URL('../../app/', import.meta.url);
const release = JSON.parse(await readFile(new URL('dist/release.json', app), 'utf8'));
assert.match(release.version, /^\d+\.\d+\.\d+$/);

const pages = await preview({
	root: fileURLToPath(app),
	configFile: false,
	preview: {
		host: '127.0.0.1',
		port: 443,
		strictPort: true,
		https: { pfx: await readFile(BASELINE_TLS_PFX), passphrase: BASELINE_TLS_PASSWORD },
		headers: { 'Content-Security-Policy': "connect-src 'self' ipc: http://ipc.localhost" }
	}
});
const served = new Set();
// Capture the incoming URL before Vite rewrites the document request to index.html.
pages.httpServer.prependListener('request', (request, response) => {
	const authority = request.headers[':authority'] ?? request.headers.host;
	if (!/^pixeldoll\.app(?::443)?$/i.test(authority ?? '')) return;
	const path = new URL(request.url, 'https://pixeldoll.app').pathname;
	response.once('finish', () => {
		if (response.statusCode === 200) served.add(path);
	});
});
const transport = new StdioClientTransport({ command: BASELINE_COMPANION });
const client = new Client({ name: 'pixeldoll-pages-compatibility', version: '1.0.0' });
let toolCount;
try {
	const timeout = { timeout: 45_000 };
	await client.connect(transport, timeout);
	assert.equal(client.getServerVersion()?.version, BASELINE_VERSION, 'Expected the installed baseline MCP companion.');
	const { tools } = await client.listTools({}, timeout);
	toolCount = tools.length;
	const overview = tools.find(({ name }) => name === 'pixeldoll_overview');
	assert.equal(overview?.annotations?.readOnlyHint, true, 'Expected the read-only Studio tool in MCP discovery.');
	const result = await client.callTool({ name: overview.name, arguments: {} }, undefined, timeout);
	assert(!result.isError, JSON.stringify(result.content));
	const block = result.content.find(({ type }) => type === 'text');
	assert(block, 'Expected the Studio tool data block.');
	const data = JSON.parse(block.text);
	assert.equal(data.app, 'PixelDoll');
	assert.equal(data.version, release.version, 'The result must come from the candidate Pages version.');
	assert.equal(data.connection.connected, false, 'The fixture must have no PixelLab connection.');
	assert(served.has('/'), 'The installed shell must load the local Pages root over HTTPS.');
	assert([...served].some((path) => path.startsWith('/assets/') && path.endsWith('.js')), 'The fixture must serve the candidate script.');
} finally {
	try {
		await client.close();
	} finally {
		await pages.close();
	}
}

const summary = `Windows ${BASELINE_VERSION} discovered ${toolCount} tools and called pixeldoll_overview on Pages ${release.version} (${release.commit}).\n`;
await new Promise((resolve, reject) => process.stdout.write(summary, (error) => (error ? reject(error) : resolve())));
// Windows can keep stdio pipes open after the MCP transport and preview have closed.
// End the probe so the PowerShell fixture can stop the installed shell and restore DNS.
process.exit(0);
