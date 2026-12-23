/// <reference types="vite/client" />
declare module 'virtual:arr-packages' {
  const manifest: { r: string; packages: string[] };
  export default manifest;
}
declare module '*.R?raw' {
  const src: string;
  export default src;
}
