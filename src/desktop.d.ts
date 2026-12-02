export {};
declare global {
  interface Window {
    studioDesktop?: {chooseDirectory:()=>Promise<string|null>};
  }
}
