/** The editor's answer to one change: null means "no change to apply" (Monaco sends undefined). */
export interface EditorDiff {
	content: string;
	dirty: boolean;
}

/**
 * Clearing a file to the empty string is a real change, not a missing value. The old guard
 * `if (!value) return;` dropped it, so the editor showed an empty buffer while the saved file
 * kept its previous content. Only `undefined` is the no-change case.
 */
export function editorDiff(value: string | undefined, fileContent: string): EditorDiff | null {
	return value === undefined ? null : { content: value, dirty: value !== fileContent };
}

/**
 * A container write is async: a bare try/catch around an unawaited writeFile clears the editor's
 * dirty flag even when the write REJECTS. Only a settled write may apply the saved state.
 */
export async function commitSave(
	write: () => Promise<void>,
	apply: () => void,
	fail: (error: unknown) => void,
	stillCurrent: () => boolean = () => true,
	onStale: () => void = () => {}
): Promise<void> {
	try {
		await write();
		/* An edit made DURING the in-flight write must not be marked saved: only the
		   content whose write settled may clear the dirty flag. */
		if (stillCurrent()) apply();
		else onStale();
	} catch (error) {
		fail(error);
	}
}
