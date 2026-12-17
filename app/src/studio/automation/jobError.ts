import { errorText, type Message } from '../../lib/message.ts';
import { PaidStepError } from '../../lib/pixellab/paid-results.ts';
import { POLICY_TEXT } from '../../lib/pixellab/client.ts';
import { englishMessage } from '../../lib/report/english.ts';
import { notSentByChoice } from '../problemSummary.ts';

const isMessage = (value: unknown): value is Message =>
	!!value && typeof value === 'object' && typeof (value as Message).key === 'string';
/** Step names are flow ids such as `motion` or endpoint paths such as `/estimate-skeleton`; anything else is dropped. */
const STEP = /^[a-z0-9/_-]{1,48}$/i;

/** The reason a local check stopped, decided from the error's structured fields first, then its English text. */
function localClass(error: unknown, text: string): string | null {
	const paid = error instanceof PaidStepError ? error.paid : undefined;
	const size = /does not fit the (\d{1,4}) px frame/i.exec(text)?.[1];
	if (paid?.failure === 'overflow' || size) {
		const frame = `${size ? `${size} px ` : ''}frame`;
		// A drawn character view: make_frame_room only adjusts a saved character, so it is drawn again instead.
		if (paid?.step === 'draw' || paid?.step === 'facing-angle')
			return `frame: The character does not fit the ${frame}. Nothing was saved. Price create_character again with dryRun and a smaller bodySize.`;
		// The motion source (the skeleton-v3 or pixminimax draw) left the frame. A v3 move is drawn whole in the frame, so
		// it fits where room below the feet does not help: a move that turns or steps sideways.
		const model =
			paid?.step === 'motion'
				? ' If room was already made, or the move turns or steps sideways, price add_move with model v3 instead (short moves).'
				: '';
		return `frame: The motion does not fit the ${frame}. review_paid_attempt shows any frames that were kept, then resolve_stopped_move action dismiss. Run make_frame_room (free) and price add_move again with dryRun.${model} Or describe a smaller motion.`;
	}
	if (paid?.failure === 'joints' || /\bjoint checks?\b/i.test(text))
		return 'joints: Joint checks did not finish or returned invalid joints, so these frames could not be posed. Check get_activity until no job is pending, then review_paid_attempt, and ask before any new paid try.';
	if (/\b(?:character|body)\b[^.]*\bchanged\b/i.test(text))
		return 'changed: The character changed while this ran (another tab, setup_character_rig or an edit), so nothing was saved. Call inspect_character, then price the work again with dryRun.';
	return null;
}

/** Provider and persisted error text can contain URLs and credentials. Publish only known reasons and guidance, plus the
 *  failing step (a flow step or endpoint path, never request data): `step` names it when the error itself does not. */
export function jobError(error: unknown, step?: string): string | null {
	if (!error) return null;
	const text = isMessage(error) ? (englishMessage(error) ?? error.key) : errorText(error);
	const failing = error instanceof PaidStepError ? error.paid.step : step;
	const reason = reasonOf(error, text);
	if (!failing || !STEP.test(failing)) return reason;
	const colon = reason.indexOf(': ');
	return `${reason.slice(0, colon)}: Failing step ${failing}. ${reason.slice(colon + 2)}`;
}

function reasonOf(error: unknown, text: string): string {
	if (notSentByChoice(error))
		return 'declined: The user chose not to send it at the storage warning, so nothing was sent or charged. Do not try again unless the user asks.';
	if (text.includes('The agent approval ended or the PixelLab connection changed.'))
		return 'approval: The budget ended or the PixelLab connection changed. No further requests were sent.';
	if (
		/\b(?:insufficient (?:credits|generations|balance)|out of (?:credits|generations)|payment required|credits exhausted|402)\b/i.test(
			text
		)
	)
		return 'credits: PixelLab needs more credits. Ask the user to check their balance.';
	if (/\b(?:unauthorized|invalid (?:api key|token)|authentication|401)\b/i.test(text))
		return 'connection: Ask the user to reconnect PixelLab in the Studio.';
	if (POLICY_TEXT.test(text))
		return 'policy: PixelLab refused it on policy; the same request can pass on another try. Only with the user’s OK, try the same work again first (check get_activity for its charge); if it keeps refusing, change the description.';
	const local = localClass(error, text);
	if (local) return local;
	if (/\b(?:no usable frames|quality checks?|misregistered)\b/i.test(text))
		return 'quality: The frames failed quality checks. Show the user what was made (inspect_item or render_frames) and ask before any new paid try.';
	if (/\b(?:timed? ?out|timeout|network|offline|failed to fetch|unknown outcome)\b/i.test(text))
		return 'connection: Call get_activity for the outcome before starting work again.';
	if (/\b(?:rate limit|capacity|too many requests|429)\b/i.test(text))
		return 'capacity: Call get_activity for the PixelLab queue.';
	if (/\b(?:validation|invalid input|unprocessable|422)\b/i.test(text))
		return 'input: PixelLab rejected the generation settings. Check the arguments and price it again with a free dry run.';
	return (
		providerClass(text) ?? 'generation: Call get_activity for details before starting work again.'
	);
}

const RETRY_GAPS =
	'Check get_activity for its charge. Only with the user’s OK, price the same work again with dryRun: it prices only what is still missing.';

/** PixelLab's own failures, from the queue's wording: an HTTP status (`POST /path -> 500: …`) or a failed job
 *  (`… (PixelLab code 3)`). Only the numbers are published, never the provider's text. */
function providerClass(text: string): string | null {
	if (/failed to start any animation jobs/i.test(text))
		return 'capacity: PixelLab was too busy to start the job, so nothing ran. Call get_activity for the PixelLab queue.';
	const status = /\s->\s(5\d\d)\b/.exec(text)?.[1];
	if (status) return `provider: PixelLab failed the request (HTTP ${status}). ${RETRY_GAPS}`;
	const code = /\(PixelLab code (\d{1,6})\)/.exec(text)?.[1];
	if (code) return `provider: PixelLab reported the job failed (code ${code}). ${RETRY_GAPS}`;
	if (/\bjob not found\b/i.test(text))
		return `provider: PixelLab deleted the job before its result was saved; it may have been charged. ${RETRY_GAPS}`;
	if (/\b(?:malformed result|result download failed)\b/i.test(text))
		return `provider: PixelLab finished, but its result could not be read; it may have been charged. ${RETRY_GAPS}`;
	return null;
}
