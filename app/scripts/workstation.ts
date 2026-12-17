import { createServer } from 'node:net';
import os from 'node:os';

// An unreferenced loopback listener lasts until this process exits, even if the caller is killed.
export function claim(port: number) {
	return new Promise<boolean>((resolve, reject) => {
		const server = createServer((socket) => socket.destroy());
		server.once('error', (error: NodeJS.ErrnoException) =>
			error.code === 'EADDRINUSE' ? resolve(false) : reject(error)
		);
		server.listen(port, '127.0.0.1', () => {
			server.unref();
			resolve(true);
		});
	});
}

export function yieldToDesktop() {
	const below = os.constants.priority.PRIORITY_BELOW_NORMAL;
	if (os.getPriority() < below) os.setPriority(below);
}
