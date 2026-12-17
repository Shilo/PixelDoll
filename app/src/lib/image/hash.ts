// SHA-256 via WebCrypto (browser + node). Hex output; manifest hashes add the "sha256:" prefix themselves.

export async function sha256(data: Uint8Array | ArrayBuffer | string): Promise<string> {
	const bytes =
		typeof data === 'string'
			? new TextEncoder().encode(data)
			: data instanceof Uint8Array
				? data
				: new Uint8Array(data);
	const buf = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
	return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const SHA256_K = /* @__PURE__ */ (() => {
	const primes: number[] = [];
	for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n);
	const fraction = (root: number) => ((root % 1) * 2 ** 32) | 0;
	return {
		start: primes.slice(0, 8).map((p) => fraction(Math.sqrt(p))),
		round: primes.map((p) => fraction(Math.cbrt(p)))
	};
})();

/** sha256 of text without waiting, for checks inside an IndexedDB transaction, which ends at an await. */
export function sha256Sync(text: string): string {
	const bytes = new TextEncoder().encode(text);
	const padded = new Uint8Array(((bytes.length + 72) >> 6) << 6);
	padded.set(bytes);
	padded[bytes.length] = 0x80;
	const view = new DataView(padded.buffer);
	view.setUint32(padded.length - 8, Math.floor(bytes.length / 2 ** 29));
	view.setUint32(padded.length - 4, bytes.length << 3);
	const hash = [...SHA256_K.start];
	const w = new Int32Array(64);
	const turn = (x: number, n: number) => (x >>> n) | (x << (32 - n));
	for (let at = 0; at < padded.length; at += 64) {
		for (let i = 0; i < 64; i++) {
			if (i < 16) {
				w[i] = view.getInt32(at + i * 4);
				continue;
			}
			const a = w[i - 15],
				b = w[i - 2];
			w[i] =
				w[i - 16] +
				w[i - 7] +
				(turn(a, 7) ^ turn(a, 18) ^ (a >>> 3)) +
				(turn(b, 17) ^ turn(b, 19) ^ (b >>> 10));
		}
		let [a, b, c, d, e, f, g, h] = hash;
		for (let i = 0; i < 64; i++) {
			const one =
				(h +
					(turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) +
					((e & f) ^ (~e & g)) +
					SHA256_K.round[i] +
					w[i]) |
				0;
			const two = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
			[h, g, f, e, d, c, b, a] = [g, f, e, (d + one) | 0, c, b, a, (one + two) | 0];
		}
		for (const [i, value] of [a, b, c, d, e, f, g, h].entries()) hash[i] = (hash[i] + value) | 0;
	}
	return hash.map((value) => (value >>> 0).toString(16).padStart(8, '0')).join('');
}

// JSON with sorted object keys, so equal params always hash equal.
export function stableStringify(v: unknown): string {
	if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
	if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
	const o = v as Record<string, unknown>;
	return `{${Object.keys(o)
		.filter((k) => o[k] !== undefined)
		.sort()
		.map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
		.join(',')}}`;
}

/** stableStringify for values that travel as JSON: an array hole is written as null, as JSON writes it, so a record held
 *  in memory with holes (import restores null anchor cells as holes) hashes the same as the JSON copy another device
 *  reads. Saved hashes elsewhere keep stableStringify, whose holes are empty. */
export function jsonStableStringify(v: unknown): string {
	if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
	if (Array.isArray(v)) return `[${Array.from(v, jsonStableStringify).join(',')}]`;
	const o = v as Record<string, unknown>;
	return `{${Object.keys(o)
		.filter((k) => o[k] !== undefined)
		.sort()
		.map((k) => `${JSON.stringify(k)}:${jsonStableStringify(o[k])}`)
		.join(',')}}`;
}

export async function selfTest() {
	console.assert(
		(await sha256('abc')) === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
		'sha256 abc'
	);
	console.assert(
		stableStringify({ b: 1, a: [1, { d: 2, c: 3 }] }) === '{"a":[1,{"c":3,"d":2}],"b":1}',
		'stableStringify'
	);
	console.assert(
		stableStringify({ a: undefined, b: null }) === '{"b":null}',
		'stableStringify undefined'
	);
}
