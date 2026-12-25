// Builds a single HTML file from src/. It runs without a server, by double click.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

const read = path => readFileSync(new URL(path, import.meta.url));
const highsFile = path => fileURLToPath(new URL(`node_modules/highs/${path}`, import.meta.url));

const bundle = async (entry, plugins = []) => {
  const result = await build({
    absWorkingDir: fileURLToPath(new URL(".", import.meta.url)),
    entryPoints: [entry],
    bundle: true,
    minify: true,
    write: false,
    format: "iife",
    target: "es2022",
    legalComments: "inline",
    // HiGHS does not need the path of its WASM file, because worker.ts provides the bytes.
    define: { "import.meta.url": '"file:///"' },
    external: ["node:*", "fs", "path", "url", "module"],
    plugins,
  });
  return result.outputFiles[0].text;
};

const workerSource = await bundle("src/dea/worker.ts");
const embedded = {
  "embedded:worker": { contents: workerSource, loader: "text" },
  "embedded:highs.wasm.gz": { contents: gzipSync(readFileSync(highsFile("build/highs.wasm")), { level: 9 }), loader: "binary" },
  "embedded:example.xlsx": { contents: read("examples/example.xlsx"), loader: "binary" },
};
const embedFiles = {
  name: "embedded",
  setup(plugin) {
    plugin.onResolve({ filter: /^embedded:/ }, ({ path }) => ({ path, namespace: "embedded" }));
    plugin.onLoad({ filter: /.*/, namespace: "embedded" }, ({ path }) => embedded[path]);
  },
};

const script = await bundle("src/main.ts", [embedFiles]);
// The licenses ask that these texts travel with every copy. The About dialog shows them.
const licenses = [
  ["EMS", read("LICENSE")],
  ["HiGHS and highs-js (https://highs.dev)", `${read("node_modules/highs/LICENSE")}\n${read("src/highs-components.txt")}`],
  ["SheetJS Community Edition (https://sheetjs.com), in minified form", read("node_modules/xlsx/LICENSE")],
].map(([name, text]) => `${name}\n${"=".repeat(name.length)}\n\n${text}`).join("\n\n");
const escapeHtml = text => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const html = read("src/index.html").toString()
  .replace("/*VERSION*/", JSON.parse(read("package.json")).version)
  .replace("/*LICENSES*/", () => escapeHtml(licenses))
  .replaceAll("/*ICON*/", `data:image/x-icon;base64,${read("src/ems.ico").toString("base64")}`)
  .replace("/*STYLE*/", () => read("src/style.css").toString())
  .replace("/*SCRIPT*/", () => script);

mkdirSync(new URL("dist/", import.meta.url), { recursive: true });
writeFileSync(new URL("dist/ems.html", import.meta.url), html);
console.log(`dist/ems.html: ${(Buffer.byteLength(html) / 1e6).toFixed(2)} MB`);
