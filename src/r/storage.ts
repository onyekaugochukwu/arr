// Where files live, and the shapes of the history, recycle bin and usage reports.
// History and the recycle bin are kept in a hidden folder inside the workspace
// (/workspace/.arr), so they persist in IndexedDB with everything else.
export const ROOT = '/workspace';
export const META = `${ROOT}/.arr`;

export interface Usage {
  files: number;
  bytes: number;
  historyBytes: number;
  trashBytes: number;
  largest: { path: string; size: number }[];
}

export interface TrashItem {
  id: string;
  path: string;
  time: number;
  dir: boolean;
  size: number;
}
