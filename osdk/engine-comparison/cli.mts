/**
 * node osdk/engine-comparison/cli.mts render [--write|--check]
 *   Render docs/engine-comparison.md and .json from the ontology.
 * node osdk/engine-comparison/cli.mts compile [--write|--check]
 *   Compile ontology.mts with @osdk/maker into ontology.json (needs `pnpm install`).
 * node osdk/engine-comparison/cli.mts record <run-dir>
 *   Write <run-dir>/raw.sha256sums and print its sha256 (the BenchmarkRun rawDataSha256).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { ontologyData } from "./data.mts";
import { renderJson, renderMarkdown } from "./functions.mts";
import { rawSha256Sums, sha256 } from "./raw-digest.mts";

const here = import.meta.dirname;
const root = resolve(here, "..", "..");
const [cmd, ...rest] = process.argv.slice(2);
const mode = rest.includes("--write") ? "write" : rest.includes("--check") ? "check" : "print";

function emit(files: [string, string][]): void {
  let stale = 0;
  for (const [path, body] of files) {
    if (mode === "write") writeFileSync(path, body);
    else if (mode === "check") {
      let current = "";
      try {
        current = readFileSync(path, "utf8");
      } catch {}
      if (current !== body) {
        console.error(`stale: ${relative(root, path)} (run: node osdk/engine-comparison/cli.mts ${cmd} --write)`);
        stale += 1;
      }
    } else process.stdout.write(body);
  }
  if (stale) process.exit(1);
}

if (cmd === "render") {
  emit([
    [join(root, "docs", "engine-comparison.md"), renderMarkdown(ontologyData)],
    [join(root, "docs", "engine-comparison.json"), renderJson(ontologyData)],
  ]);
} else if (cmd === "compile") {
  const { defineOntology } = await import("@osdk/maker");
  const ir = await defineOntology("", async () => await import("./ontology.mts"), undefined, undefined);
  const body = `${JSON.stringify(ir, (key, value) => (key === "linkedInterfaces" ? undefined : value), 2)}\n`;
  emit([[join(here, "ontology.json"), body]]);
} else if (cmd === "record") {
  const runDir = resolve(rest.find((a) => !a.startsWith("--")) ?? "");
  const listing = rawSha256Sums(runDir);
  writeFileSync(join(runDir, "raw.sha256sums"), listing);
  console.log(sha256(listing));
} else {
  console.error("usage: cli.mts render|compile [--write|--check] | record <run-dir>");
  process.exit(2);
}
