// Serves the repository root on localhost so the mockups can load the app's real fixture and world art.
// Run from anywhere: node docs/design/2026-12-09-creation-redesign/serve.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const port = 5291;
const mime = {
	'.html': 'text/html; charset=utf-8',
	'.css': 'text/css',
	'.js': 'text/javascript',
	'.mjs': 'text/javascript',
	'.json': 'application/json',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.md': 'text/plain; charset=utf-8'
};
const start = '/docs/design/2026-12-09-creation-redesign/mockups/index.html';

http
	.createServer((request, response) => {
		const url = new URL(request.url, 'http://localhost');
		// Redirect instead of serving the gallery at "/", so its relative links resolve.
		if (url.pathname === '/') {
			response.writeHead(302, { Location: start }).end();
			return;
		}
		const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
		if (!file.startsWith(root + path.sep)) {
			response.writeHead(403).end();
			return;
		}
		fs.readFile(file, (error, data) => {
			if (error) {
				response.writeHead(404).end('Not found');
				return;
			}
			response.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
			response.end(data);
		});
	})
	.listen(port, '127.0.0.1', () => console.log(`Creation redesign mockups: http://127.0.0.1:${port}/`));
