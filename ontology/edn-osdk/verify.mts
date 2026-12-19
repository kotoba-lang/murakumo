import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { TRACKED_PILOT_PATHS } from "./cohort.mts";
import { canonicalEdnHash, inspectEdnStructure, parseEdnAll } from "./pilot/edn-parser.mts";
import { classifyCandidatePath, isExcludedDirName } from "./pilot/exclusions.mts";
import { inferOsdkModelFromEdn } from "./pilot/generator.mts";
import type { InventoryReport, ScannedArtifact } from "./pilot/scan.mts";

const repoId = "kotoba-lang/murakumo";
const packageRoot = fileURLToPath(new URL(".", import.meta.url));
const checkout = realpathSync(join(packageRoot, "../.."));
const output = join(packageRoot, "data.osdk.mts");
const pinnedGenerator = "00e342a75345da024858c794280aba19e26fd8bfbfe10f4bab62debc566872fb";

class VerificationError extends Error {}

function sha256(contents: Buffer): string {
  return createHash("sha256").update(contents).digest("hex");
}

function git(root: string, args: string[]): string {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd();
}

function checkInput(root: string, path: string): string {
  const decision = classifyCandidatePath(path);
  if (posix.isAbsolute(path) || path !== posix.normalize(path) || path.startsWith("../") ||
      /[\\\u0000-\u001f\u007f]/u.test(path) || !decision.allow || decision.kind !== "edn-data") {
    throw new VerificationError("An input path failed the pilot metadata policy.");
  }
  const fullPath = join(root, path);
  const metadata = lstatSync(fullPath);
  if (!metadata.isFile() || metadata.nlink !== 1 || realpathSync(fullPath) !== fullPath) {
    throw new VerificationError("An input is not a regular, unaliased file in the source checkout.");
  }
  return fullPath;
}

function project(path: string, raw: Buffer) {
  const forms = parseEdnAll(raw.toString("utf8"));
  const stats = inspectEdnStructure(forms);
  const model = inferOsdkModelFromEdn(repoId, path, forms, new Set());
  // Publish only schema shape. EDN keys, scalar values, seed records and other
  // source text can carry machine paths or private data.
  return {
    relativePath: path,
    canonicalSha256: canonicalEdnHash(forms),
    formCount: forms.length,
    keyCount: stats.keys.length,
    taggedLiteralCount: stats.taggedValues.length,
    schemaKind: model.schemaKind,
    inferredRecordCount: model.seedRecords.length,
    objectShapeJson: JSON.stringify(model.objects.map(object => object.properties.map(property => property.type))),
  };
}

function countSensitiveMetadata(root: string, path = "", depth = 0): number {
  if (depth > 12) return 0;
  let count = 0;
  for (const entry of readdirSync(join(root, path), { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory() && !isExcludedDirName(entry.name)) {
      count += countSensitiveMetadata(root, child, depth + 1);
    } else if (entry.isFile()) {
      const decision = classifyCandidatePath(child);
      if (!decision.allow && decision.reason === "sensitive-file") count++;
    }
  }
  return count;
}

function localInputs(pilotPackage: string): { artifact: ScannedArtifact; fullPath: string }[] {
  const inventory = JSON.parse(readFileSync(join(pilotPackage, "reports/inventory.json"), "utf8")) as InventoryReport;
  const repo = inventory.repositories.find(row => row.repoId === repoId);
  const artifacts = inventory.artifacts.filter(row => row.repoId === repoId && row.format === "edn");
  const paths = new Set(artifacts.map(row => row.relativePath));
  if (!repo || repo.ednDataCount !== 75 || repo.ednExcludedSensitiveCount !== 6 ||
      artifacts.length !== 75 || paths.size !== 75 || !TRACKED_PILOT_PATHS.every(path => paths.has(path))) {
    throw new VerificationError("Local pilot inventory did not match the authorized 75-input cohort.");
  }

  const root = realpathSync(repo.canonicalPath);
  const origin = git(root, ["config", "--get", "remote.origin.url"]);
  if (!/^(?:git@github\.com:|https:\/\/github\.com\/)kotoba-lang\/murakumo(?:\.git)?$/.test(origin) ||
      git(root, ["rev-parse", "--show-toplevel"]) !== root || countSensitiveMetadata(root) !== 6) {
    throw new VerificationError("Local source root or its six metadata exclusions could not be verified.");
  }

  const tracked = new Set<string>(TRACKED_PILOT_PATHS);
  return artifacts.filter(row => !tracked.has(row.relativePath)).map(artifact => {
    const fullPath = checkInput(root, artifact.relativePath);
    if (artifact.absolutePath !== fullPath || artifact.parseStatus !== "ok" ||
        !/^[0-9a-f]{64}$/.test(artifact.sha256) ||
        git(root, ["check-ignore", "--", artifact.relativePath]) !== artifact.relativePath) {
      throw new VerificationError("An opt-in input was not verified as an ignored file in the pilot metadata.");
    }
    return { artifact, fullPath };
  });
}

function verifyLocal(inputs: ReturnType<typeof localInputs>): void {
  for (const { artifact, fullPath } of inputs) {
    const raw = readFileSync(fullPath);
    if (sha256(raw) !== artifact.sha256 || project(artifact.relativePath, raw).formCount !== artifact.formCount) {
      throw new VerificationError("An opt-in input differs from its pilot inventory snapshot.");
    }
  }
  console.log("Opt-in local inventory parity: 2/2. Pilot cohort coverage: 75/75.");
}

function main(args: string[]): void {
  const write = args.length === 1 && args[0] === "--write";
  const local = args.length === 2 && args[0] === "--local-pilot" ? args[1] : undefined;
  if (args.length && !write && !local) {
    throw new VerificationError("Usage: pnpm run verify-parity [--local-pilot <pilot-package-directory>]");
  }
  if (sha256(readFileSync(join(packageRoot, "pilot/generator.mts"))) !== pinnedGenerator) {
    throw new VerificationError("The vendored generator does not match the Kanji #655 checksum.");
  }
  const tracked = new Set(git(checkout, ["ls-files", "-z", "--", "*.edn"]).split("\0"));
  if (new Set(TRACKED_PILOT_PATHS).size !== 73 || TRACKED_PILOT_PATHS.length !== 73 ||
      !TRACKED_PILOT_PATHS.every(path => tracked.has(path))) {
    throw new VerificationError("The checkout does not contain the 73 tracked pilot inputs.");
  }
  const sources = TRACKED_PILOT_PATHS.map(path => ({ path, fullPath: checkInput(checkout, path) }));
  const optionalInputs = local ? localInputs(local) : undefined;
  const rows = sources.map(({ path, fullPath }) => project(path, readFileSync(fullPath)));
  const contents = "// Generated by pnpm run generate. Publishes the sanitized EDN artifact projection.\n" +
    "export const EDN_ARTIFACTS = " + JSON.stringify(rows, null, 2) + " as const;\n";
  if (write) {
    writeFileSync(output, contents, "utf8");
    console.log("Generated 73 tracked projections.");
  } else if (readFileSync(output, "utf8") !== contents) {
    throw new VerificationError("Tracked projection drift detected. Regenerate and review the diff.");
  } else {
    console.log("Tracked sanitized projection parity: 73/73.");
  }
  if (optionalInputs) verifyLocal(optionalInputs);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof VerificationError ? error.message : "EDN verification failed while reading or converting an input.");
  process.exitCode = 1;
}
