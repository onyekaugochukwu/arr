// Where R packages come from: the CRAN packages that ship with arr (served from this site,
// so they work offline once cached) and webR's CRAN mirror for everything else.
import manifest from 'virtual:arr-packages';

export const CRAN_MIRROR = 'https://repo.r-wasm.org/';

/** The repository of packages hosted with arr. */
export function repoBase() {
  return new URL('repo/', document.baseURI).href;
}

/** Names of the packages hosted with arr. */
export function bundledPackages(): string[] {
  return manifest.packages;
}

export const rVersion: string = manifest.r;
