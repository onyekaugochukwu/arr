import type { Shell } from './shell.svelte';

/** The single terminal, so the editor's Run button can type into it. */
export const terminal: { shell: Shell | null } = { shell: null };
