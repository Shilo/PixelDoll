/** A device-local reminder can be snoozed until a later launch or turned off permanently. */
export function reminderPreference(key: string, snoozeMs: number) {
	const launchedAt = Date.now();

	function read() {
		try {
			return localStorage.getItem(key);
		} catch {
			return null;
		}
	}

	let preference = $state(read());

	function save(value: string | null) {
		preference = value;
		try {
			if (value === null) localStorage.removeItem(key);
			else localStorage.setItem(key, value);
		} catch {
			// The current visit still honors the choice when storage is unavailable.
		}
	}

	if (typeof addEventListener === 'function')
		addEventListener('storage', (event) => {
			if (event.key === key || event.key === null) preference = read();
		});

	return {
		off: () => preference === 'off',
		allowed: () => preference !== 'off' && !(Number(preference) > launchedAt),
		snooze: () => save(String(Date.now() + snoozeMs)),
		stop: () => save('off'),
		enable: () => save(null)
	};
}
