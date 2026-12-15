// Problems a Report button showed in this tab, so an AI app can fetch the same public report the user could open
// (get_problem_report). Kept in memory only, like the trail.
import type { Problem } from '../lib/report/report.ts';

const shownProblems: { id: string; at: number; problem: Problem }[] = [];
const KEPT_PROBLEMS = 20;

/** Notes a problem a Report button shows. The same failure shown again (a rerender) is noted once. */
export function noteShownProblem(problem: Problem) {
	const known = shownProblems.find(
		(entry) =>
			entry.problem.error === problem.error &&
			entry.problem.message?.key === problem.message?.key &&
			entry.problem.record === problem.record
	);
	if (known && (problem.error !== undefined || problem.message !== undefined)) return;
	shownProblems.unshift({ id: crypto.randomUUID(), at: Date.now(), problem });
	shownProblems.length = Math.min(shownProblems.length, KEPT_PROBLEMS);
}

export const recentProblems = () => [...shownProblems];
