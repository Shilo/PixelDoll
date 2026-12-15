// Claude Code Elicitation hook for agent-journey.mjs: forwards PixelDoll's question to the harness, which answers it
// like a user in the AI app, and prints the harness's decision. Any failure cancels, so PixelDoll asks in its window.
const cancel = { hookSpecificOutput: { hookEventName: 'Elicitation', action: 'cancel' } };
let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;
let output = cancel;
try {
	const response = await fetch(process.env.PIXELDOLL_JOURNEY_HOOK_URL, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: input,
		signal: AbortSignal.timeout(20_000)
	});
	if (!response.ok) throw new Error(`harness replied ${response.status}`);
	output = await response.json();
} catch (error) {
	console.error(`PixelDoll journey hook: ${error.message}`);
}
process.stdout.write(JSON.stringify(output));
