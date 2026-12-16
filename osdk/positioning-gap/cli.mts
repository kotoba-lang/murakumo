/**
 * node osdk/positioning-gap/cli.mts render [--write|--check]
 *   Compute the gap and render docs/positioning-gap.md and .json from the ontology.
 * node osdk/positioning-gap/cli.mts compile [--write|--check]
 *   Compile ontology.mts with @osdk/maker into ontology.json (needs `pnpm install`).
 * node osdk/positioning-gap/cli.mts gap
 *   Print the gap summary (fit, area coverage, critical path) as JSON.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { positioningData } from "./data.mts";
import { computeGap, renderJson, renderMarkdown } from "./functions.mts";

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
        console.error(`stale: ${relative(root, path)} (run: node osdk/positioning-gap/cli.mts ${cmd} --write)`);
        stale += 1;
      }
    } else process.stdout.write(body);
  }
  if (stale) process.exit(1);
}

if (cmd === "render") {
  emit([
    [join(root, "docs", "positioning-gap.md"), renderMarkdown(positioningData)],
    [join(root, "docs", "positioning-gap.json"), renderJson(positioningData)],
  ]);
} else if (cmd === "compile") {
  const { defineOntology } = await import("@osdk/maker");
  const ir = await defineOntology("", async () => await import("./ontology.mts"), undefined, undefined);
  const body = `${JSON.stringify(ir, (key, value) => (key === "linkedInterfaces" ? undefined : value), 2)}\n`;
  emit([[join(here, "ontology.json"), body]]);
} else if (cmd === "gap") {
  const { requirements, criticalPath, ...summary } = computeGap(positioningData);
  console.log(JSON.stringify({ ...summary, criticalPath: { path: criticalPath.path, lengthDays: criticalPath.lengthDays, remainingEffortDays: criticalPath.remainingEffortDays } }, null, 2));
} else {
  console.error("usage: cli.mts render|compile [--write|--check] | gap");
  process.exit(2);
}
