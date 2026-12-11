/** Ctrl or Cmd+Enter in a description field presses its form's paid action; plain Enter never does. */
export function isSubmitShortcut(event: KeyboardEvent) {
	return (
		event.key === 'Enter' &&
		(event.ctrlKey || event.metaKey) &&
		!event.altKey &&
		!event.shiftKey &&
		!event.isComposing &&
		!event.repeat &&
		!event.defaultPrevented
	);
}
