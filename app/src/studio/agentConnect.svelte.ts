// An AI app asked the user to connect or replace the PixelLab key (connect_pixellab). Connect names the app and its
// reason, and tells the waiting call when it closes or connects; the call reads the outcome from the app state, so the
// key never passes through it.

export interface AgentConnectRequest {
	/** The AI app's cleaned name. */
	app: string;
	reason: string;
	replace: boolean;
}

export const agentConnect = $state<{ request: AgentConnectRequest | null }>({ request: null });

let ended: (() => void) | undefined;

/** Shows the request on Connect until `ended` runs, which endAgentConnect calls. Returns a function that clears it. */
export function showAgentConnect(request: AgentConnectRequest, onEnd: () => void): () => void {
	agentConnect.request = request;
	ended = onEnd;
	return () => {
		if (ended !== onEnd) return;
		ended = undefined;
		agentConnect.request = null;
	};
}

/** Connect closed or finished connecting: the waiting call settles. */
export function endAgentConnect() {
	ended?.();
}
