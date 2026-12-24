// AWAI-4194 (B26-16): hermes/ is history. Nothing that runs may load a profile from it, and it holds no secret value.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../../", import.meta.url).pathname;
const tracked = (...paths: string[]) =>
  execFileSync("git", ["ls-files", "-z", "--", ...paths], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);

/** Assignments of a literal to a credential-looking key; references to a variable or a key name are fine. */
export function secretLiterals(text: string): string[] {
  const found: string[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*"?:?(?:api[_-]?key|token|secret|password|private[_-]?key|seed)"?\s*[:=]?\s+"?([A-Za-z0-9+/_.=-]{20,})"?\s*$/i.exec(line);
    if (m && !/^[A-Z][A-Z0-9_]+$/.test(m[1])) found.push(line.trim().slice(0, 24));
    if (/-{5}BEGIN [A-Z ]*PRIVATE KEY-{5}|\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|kb_sa_[A-Za-z0-9]{16,})/.test(line)) found.push("credential");
  }
  return found;
}

test("no runtime, service, deploy or release source reads hermes/profiles", () => {
  const readers = tracked("src", "scripts", "services", "deploy", "nixos", "bin", "release", "kotoba")
    .filter((f) => /hermes\/profiles|\.hermes\//.test(readFileSync(root + f, "utf8")));
  assert.deepEqual(readers, []);
});

test("the retired profiles say so and hold no secret value", () => {
  assert.match(readFileSync(root + "hermes/README.md", "utf8"), /Retired, history only/);
  for (const f of tracked("hermes")) assert.deepEqual(secretLiterals(readFileSync(root + f, "utf8")), [], f);
});

test("the secret check does catch one", () => {
  assert.equal(secretLiterals('api_key: "abcdefghijklmnopqrstuvwx"').length, 1);
  assert.equal(secretLiterals(["-----BEGIN", "PRIVATE KEY-----"].join(" ")).length, 1);
  assert.equal(secretLiterals("key_env: CUSTOM_PROVIDER_MURAKUMO_KEY").length, 0);
});
