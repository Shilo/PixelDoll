import { LocalizedError } from '../lib/message.ts';

/** What a batch of failed stops needs to tell the user. A cancel whose save failed stays canceled in this tab and can be
 *  saved again; a stop PixelLab or the running tab did not confirm may still run and charge. One batch can hold both, and
 *  neither may hide the other: the unconfirmed stop is the one that can still cost money. */
export function stopFailureNotices(failures: readonly { id: string; error: unknown }[]) {
	return {
		unsaved: failures.filter(({ error }) => !(error instanceof LocalizedError)).map(({ id }) => id),
		unconfirmed: failures.find(
			(failure): failure is { id: string; error: LocalizedError } =>
				failure.error instanceof LocalizedError
		)?.error
	};
}
