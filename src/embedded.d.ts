// build.mjs creates these modules. They put files directly into the HTML page.
declare module "embedded:worker" {
  const source: string;
  export default source;
}
declare module "embedded:highs.wasm.gz" {
  const bytes: Uint8Array<ArrayBuffer>;
  export default bytes;
}
declare module "embedded:example.xlsx" {
  const bytes: Uint8Array<ArrayBuffer>;
  export default bytes;
}
