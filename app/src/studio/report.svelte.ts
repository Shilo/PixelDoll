// "Report this problem": any failure surface hands reportProblem what it knows, and ReportDialog shows the exact public
// report before GitHub's prefilled issue form opens. See lib/report/report.ts for what a report may contain.
import { getLocale } from 'whisper-i18n/svelte';
import {
	browserEnvironment,
	buildReport,
	statusIn,
	type Problem,
	type ProblemFacts,
	type ReportContext
} from '../lib/report/report.ts';
import { debugKeys } from '../lib/debug/log.ts';
import { englishMessage } from '../lib/report/english.ts';
import { get } from 'svelte/store';
import { errorRecordId, privateDetails, type PrivateDetailId } from '../lib/report/private.ts';
import { queue, queueErrorParts, type JobRec } from '../lib/pixellab/queue.ts';
import { app } from '../lib/app.svelte.ts';
import { storagePersisted } from '../lib/store/db.ts';
import type { Message } from '../lib/message.ts';
import { captureProblem } from './problemCapture.svelte.ts';
import { settledAt } from './trail.svelte.ts';

export type { Problem } from '../lib/report/report.ts';

/** The problem the preview shows and its context, frozen when Report was pressed; the preview builds the report itself, as
 *  the private details the person ticks change it. Raw: the stored request and error stay as they were. */
class ReportDialogState {
	open = $state.raw<{ problem: Problem; context: ReportContext } | null>(null);
}
export const reportDialog = new ReportDialogState();

/** A problem not captured where it was shown (a stored failure) is captured now, without this moment's page state: that
 *  describes the press, not the failure. */
function captured(problem: Problem): Problem {
	const frozen = captureProblem(problem, problem.failedAt, false);
	// Any surface that shows an error naming a stored request can offer that request's private details.
	const id = frozen.job ? undefined : errorRecordId(frozen.error);
	const job = frozen.job ?? (id ? get(queue).jobs.find((record) => record.id === id) : undefined);
	return job ? { ...frozen, job } : frozen;
}

function reportContext(): ReportContext {
	return {
		env: browserEnvironment(getLocale() || 'en', storagePersisted()),
		english: englishMessage,
		// The folder of the page, so a copy served from a subpath still finds its own files.
		base: new URL('.', location.href).href.replace(/\/$/, ''),
		now: performance.now(),
		keys: debugKeys()
	};
}

/** Opens the report preview. */
export function reportProblem(problem: Problem) {
	reportDialog.open = { problem: captured(problem), context: reportContext() };
}

/** The private details a captured problem offers, as the report preview lists them. An error whose words are the message
 *  the report already shows adds nothing. */
export const problemDetails = (problem: Problem, context: ReportContext) =>
	privateDetails(problem, problem.message && context.english?.(problem.message));

/** Details an agent can add for the user (get_problem_report): images cannot travel in the issue link. */
export const linkDetailIds = (problem: Problem): PrivateDetailId[] =>
	problemDetails(captured(problem), reportContext())
		.map((detail) => detail.id)
		.filter((id) => id !== 'images');

/** The public report for a problem, as the report preview shows it with `include` ticked; none by default. */
export function problemReport(problem: Problem, include: readonly PrivateDetailId[] = []) {
	const frozen = captured(problem),
		context = reportContext();
	const shared = include.length
		? problemDetails(frozen, context).filter(
				(detail) => detail.id !== 'images' && include.includes(detail.id)
			)
		: [];
	return buildReport(frozen, context, shared);
}

export function closeReport() {
	reportDialog.open = null;
}

const isMessage = (value: Message | string | undefined): value is Message =>
	typeof value === 'object';

/** The failed balance check: only its error text is kept, but its request and HTTP status are safe to report. */
export const balanceFacts = (): ProblemFacts => ({
	method: 'GET',
	endpoint: '/balance',
	status: statusIn(app.balanceError)
});

/** The allow-listed facts of a failed or lost PixelLab request, and the app message it showed. */
export function jobProblem(
	record: JobRec
): Pick<Problem, 'message' | 'facts' | 'record' | 'job' | 'failedAt'> {
	const failed = record.jobs.find((job) => job.error);
	const facts: ProblemFacts = {
		method: record.method,
		endpoint: record.endpoint,
		state: record.state,
		attempts: record.attempts,
		status: statusIn(record.error),
		jobStatus: failed?.status,
		errorCode: record.jobs.find((job) => job.errorCode !== undefined)?.errorCode,
		seconds:
			record.finishedAt && record.submittedAt
				? Math.round((record.finishedAt - record.submittedAt) / 1000)
				: undefined
	};
	// Settled in this tab: its trail ends there. From an earlier visit or another tab: no trail at all.
	return {
		message: queueErrorParts(record).find(isMessage),
		facts,
		record: true,
		job: record,
		failedAt: settledAt(record.id)
	};
}
