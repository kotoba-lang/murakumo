// Every EDN file the build reads must hold exactly one top-level form.
// tools.deps and nbb read the first form of deps.edn / nbb.edn, so text left
// after the closing brace either breaks resolution or is ignored in silence
// (kotoba-lang/murakumo#361).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "../..");
const CLOSER: Record<string, string> = { "{": "}", "[": "]", "(": ")" };

/** Count top-level forms; throws on unbalanced brackets or an open string. */
export function countForms(text: string): number {
  const open: string[] = [];
  let forms = 0;
  let i = 0;
  const started = () => { if (open.length === 0) forms += 1; };
  while (i < text.length) {
    const c = text[i];
    if (/[\s,]/.test(c)) { i += 1; continue; }
    if (c === ";") {
      while (i < text.length && text[i] !== "\n") i += 1;
      continue;
    }
    if (c === '"') {
      started();
      i += 1;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      if (i >= text.length) throw new Error("unterminated string");
      i += 1;
      continue;
    }
    if (c === "#") {
      if (text[i + 1] === "_") throw new Error("discard (#_) is not supported here; use a ; comment");
      // `#{` opens a set; `#tag` and `#:ns` belong to the form that follows.
      i += 1;
      while (i < text.length && !/[\s,{[("]/.test(text[i])) i += 1;
      continue;
    }
    if (c in CLOSER) {
      started();
      open.push(CLOSER[c]);
      i += 1;
      continue;
    }
    if ("}])".includes(c)) {
      const expected = open.pop();
      if (expected !== c) throw new Error(`unexpected ${c} at offset ${i}`);
      i += 1;
      continue;
    }
    started();
    i += c === "\\" ? 2 : 1;
    while (i < text.length && !/[\s,;"{}()[\]]/.test(text[i])) i += 1;
  }
  if (open.length > 0) throw new Error(`missing ${open.reverse().join("")}`);
  return forms;
}

test("the counter sees text left after the closing brace", () => {
  assert.equal(countForms('{:a "}" ; }\n :b #{1} :c \\} :d #:x{:y 1}}\n'), 1);
  assert.equal(countForms("{:deps {}}\n:factory {:x 1}\n"), 3);
  assert.throws(() => countForms("{:deps {}}}\n"), /unexpected \}/);
  assert.throws(() => countForms("{:deps {}\n"), /missing \}/);
});

test("deps.edn, nbb.edn and the other root EDN files hold one form each", () => {
  const files = execFileSync("git", ["ls-files", "--", ":(glob)*.edn"], { cwd: root, encoding: "utf8" })
    .split("\n").filter(Boolean);
  assert.ok(files.includes("deps.edn") && files.includes("nbb.edn"), "deps.edn and nbb.edn must be checked");
  for (const file of files) {
    let forms: number;
    try { forms = countForms(readFileSync(resolve(root, file), "utf8")); }
    catch (error) { assert.fail(`${file}: ${(error as Error).message}`); }
    assert.equal(forms, 1, `${file} has ${forms} top-level forms`);
  }
});
