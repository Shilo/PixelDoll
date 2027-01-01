const POLL = [60_000, 120_000, 300_000] as const;
const MAX_SAVE_DELAY = 30_000;

/** The first edit sets a deadline. Later writes can move the debounce up to that deadline. */
export class SyncSchedule {
	private firstWrite?: number;
	private lastWrite?: number;
	private quietPolls = 0;

	constructor(private readonly saveDelay: number) {}

	wrote(now: number) {
		this.firstWrite ??= now;
		this.lastWrite = now;
	}

	get dirty() {
		return this.firstWrite !== undefined;
	}

	get saveAt() {
		return this.firstWrite === undefined || this.lastWrite === undefined
			? Infinity
			: Math.min(this.firstWrite + MAX_SAVE_DELAY, this.lastWrite + this.saveDelay);
	}

	takeWrites() {
		const dirty = this.dirty;
		this.firstWrite = this.lastWrite = undefined;
		return dirty;
	}

	nextPoll(changed: boolean) {
		if (changed) this.reset();
		const delay = POLL[this.quietPolls]!;
		if (!changed) this.quietPolls = Math.min(this.quietPolls + 1, POLL.length - 1);
		return delay;
	}

	reset() {
		this.quietPolls = 0;
	}
}
