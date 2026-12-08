import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

// Observe calls below the client, including tools invoked inside Code Mode.
const [executable, log, ...args] = process.argv.slice(2);
const child = spawn(executable, args, {
  stdio: ["pipe", "pipe", "inherit"],
  windowsHide: true,
});
const pending = new Map();
let sequence = 0;
const processKey = randomUUID();
const record = (entry) =>
  appendFileSync(log, JSON.stringify({ processKey, pid: process.pid, ...entry }) + "\n");
const lines = (input, output, observe) => {
  createInterface({ input, crlfDelay: Infinity }).on("line", (line) => {
    // Forward every line unchanged so the client still sees a server stdout bug; only observation skips it.
    output.write(line + "\n");
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      process.stderr.write("PixelDoll journey proxy saw a non-JSON line.\n");
      return;
    }
    if (message && typeof message === "object") observe(message);
  });
};
lines(process.stdin, child.stdin, (message) => {
  if (message.method !== "tools/call") return;
  const { name, arguments: input = {} } = message.params;
  const call = { sequence: sequence++, name, input };
  pending.set(message.id, call);
  record({ call });
});
lines(child.stdout, process.stdout, (message) => {
  const call = pending.get(message.id);
  if (!call || message.method) return;
  pending.delete(message.id);
  const content = message.result?.content ?? [];
  const text = content
    .filter(({ type }) => type === "text")
    .map((part) => part.text)
    .join("\n");
  record({
    sequence: call.sequence,
    isError: !!(message.error || message.result?.isError),
    text: text || (message.error ? JSON.stringify(message.error) : ""),
    resultBytes: Buffer.byteLength(
      text || JSON.stringify(message.result ?? message.error ?? {}),
    ),
    images: content.filter(({ type }) => type === "image").length,
  });
});
process.stdin.on("end", () => child.stdin.end());
child.on("close", (code) => {
  process.exitCode = code ?? 1;
  process.stdin.destroy();
});
child.stdin.on("error", (error) => {
  if (error.code !== "EPIPE") throw error;
});
