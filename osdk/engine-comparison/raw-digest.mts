import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const sha256 = (b: string | Buffer): string => createHash("sha256").update(b).digest("hex");

/** sha256sum-style listing of every file under <runDir>/raw/, sorted by name (bench/published convention). */
export function rawSha256Sums(runDir: string): string {
  const rawDir = join(runDir, "raw");
  return readdirSync(rawDir)
    .sort()
    .map((name) => `${sha256(readFileSync(join(rawDir, name)))}  raw/${name}\n`)
    .join("");
}
