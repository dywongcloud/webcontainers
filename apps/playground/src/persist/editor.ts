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
