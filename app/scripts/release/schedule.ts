const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const dayMs = 86_400_000;

type Schedule = {
	every: 'week' | '2 weeks' | 'month';
	day: string;
	hourUtc: number;
	anchor: string;
};

export function cutoffs(schedule: Schedule, after: Date | undefined, until: Date): Date[] {
	const { anchor, day, every, hourUtc } = schedule;
	const weekday = weekdays.indexOf(day);
	const start = new Date(anchor + 'T00:00:00Z');
	if (
		!['week', '2 weeks', 'month'].includes(every) ||
		weekday < 0 ||
		!Number.isInteger(hourUtc) ||
		hourUtc < 0 ||
		hourUtc > 23 ||
		!Number.isFinite(+start) ||
		start.toISOString().slice(0, 10) !== anchor ||
		!Number.isFinite(+until)
	)
		throw new Error('Invalid release schedule or cutoff time');
	start.setUTCHours(hourUtc);
	const result: Date[] = [];
	const include = (date: Date) => {
		if (date >= start && date <= until && (!after || date > after)) result.push(date);
	};
	if (every === 'month') {
		const from = after && after > start ? after : start;
		const month = new Date(from);
		month.setUTCDate(1);
		month.setUTCHours(hourUtc, 0, 0, 0);
		for (; month <= until; month.setUTCMonth(month.getUTCMonth() + 1)) {
			const first = new Date(month);
			first.setUTCDate(1 + ((weekday - first.getUTCDay() + 7) % 7));
			include(first);
		}
	} else {
		const interval = (every === 'week' ? 7 : 14) * dayMs;
		const first = after ? Math.max(0, Math.floor((+after - +start) / interval) + 1) : 0;
		for (let time = +start + first * interval; time <= +until; time += interval)
			include(new Date(time));
	}
	return result;
}

/** A manual dispatch must not move the schedule past an unpublished weekly release. */
export function manualCutoffs(
	scheduled: Date[],
	until: Date,
	previous: Date | undefined,
	staged: { date: Date; sha: string } | undefined,
	buildAt: (date: Date) => { sha: string; version: string } | undefined,
	isNewVersion: (version: string) => boolean
): Date[] {
	if (previous && until <= previous) return [];
	const candidate = buildAt(until);
	if (staged) {
		if (
			(!previous || staged.date > previous) &&
			staged.date <= until &&
			candidate?.sha === staged.sha
		)
			return [staged.date];
		throw new Error('A different release is staged. Resume it with Release now turned off.');
	}
	for (const date of scheduled) {
		if (date >= until) break;
		const build = buildAt(date);
		if (build && isNewVersion(build.version))
			throw new Error(
				`A scheduled release is due at ${date.toISOString()}. Run the release with Release now turned off first.`
			);
	}
	return [until];
}

/** A completed dispatch can be retried, but a fresh request should explain why it has nothing to publish. */
export function requireManualRelease(
	cutoff: Date,
	previous: { cutoff: string; version: string } | undefined,
	liveVersion: string | undefined
) {
	if (previous?.cutoff === cutoff.toISOString()) return;
	const next = 'Wait for a newer build to deploy to Pages, then run Release now again.';
	if (!liveVersion) throw new Error(`No successful Pages deployment was live at dispatch. ${next}`);
	const reason =
		liveVersion === previous?.version
			? `The live build v${liveVersion} is already released.`
			: `The live build v${liveVersion} is not newer than the last release v${previous?.version}.`;
	throw new Error(`${reason} ${next}`);
}
