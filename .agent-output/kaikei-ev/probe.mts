import { chromium } from "playwright-core";
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
const root = new URL("../", import.meta.url);
let dir = new URL(".agent-output/oct/", root);
const types: Record<string,string> = { html: "text/html; charset=utf-8", js: "text/javascript", cljs: "text/plain; charset=utf-8", json: "application/json" };
const b = await chromium.launch({ channel: "chrome" });
const ctx = await b.newContext({ locale: "ja-JP" });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("PAGEERROR", e.message.slice(0, 300)));
await page.route("**/*", async (r) => {
  const u = new URL(r.request().url());
  if (u.origin !== "http://localhost") { console.log("OUT", u.href); return r.abort(); }
  const f = new URL(u.pathname === "/" ? "index.html" : u.pathname.slice(1), dir);
  if (!existsSync(f)) return r.fulfill({ status: 404 });
  return r.fulfill({ status: 200, contentType: types[f.pathname.split(".").at(-1)!] ?? "application/octet-stream", body: await readFile(f) });
});
const open = async () => { await page.goto("http://localhost/"); await page.locator(".kk-toolbar").waitFor({ timeout: 20000 }); await page.waitForTimeout(300); };
const ev = (s: string) => page.evaluate((s) => String((globalThis as any).scittle.core.eval_string(s)), s);
const file = async (n: string, account?: string) => {
  const bytes = [...await readFile(new URL(`test/fixtures/${n}`, root))];
  await page.evaluate(([bytes, n]) => { (globalThis as any).__b = new Uint8Array(bytes as number[]); (globalThis as any).__n = n; }, [bytes, n]);
  await ev(`(do (re-frame.core/dispatch-sync [:run-import-bytes js/__b js/__n (str "sha-" js/__n)]) nil)`);
  console.log(n, await ev(`(pr-str (select-keys (get-in @re-frame.db/app-db [:ui :import-result]) [:format :added :duplicates :invoices-added :lines-added :error]))`));
};
const raw = () => page.evaluate(() => new Promise<string>((ok, no) => { const q = indexedDB.open("itonami.kaikei", 2); q.onsuccess = () => { const t = q.result.transaction("state").objectStore("state").get("itonami.kaikei.v1"); t.onsuccess = () => { q.result.close(); ok(t.result); }; t.onerror = no; }; }));
const summary = () => ev(`(let [d (:data @re-frame.db/app-db)] (pr-str {:entries (count (:entries d)) :accounts (count (:accounts d)) :invoices (count (:invoices d)) :lines (count (:statement-lines d)) :files (count (:files d)) :rules (count (:rules d)) :keys (sort (keys d)) :ui (select-keys (:ui @re-frame.db/app-db) [:fy-start :pl-style :load-error :store-error])}))`);
export { page, ctx, open, ev, file, raw, summary };
await open();
await ev(`(do (re-frame.core/dispatch-sync [:load-sample]) nil)`);
console.log(await summary());
for (const f of ["mf.csv", "mf-invoices.json", "freee-invoices.csv", "mufg-personal.csv", "mf-statement-sjis.csv", "paypay-bank.csv"]) await file(f);
await ev(`(doseq [e [[:post-all-invoices] [:set-fy-start "4"] [:set-pl-style "us"]]] (re-frame.core/dispatch-sync e))`);
console.log(await summary());
console.log(await ev(`(pr-str (mapv #(select-keys % [:id :status :number :kind]) (:invoices (:data @re-frame.db/app-db))))`));
console.log(await ev(`(pr-str (frequencies (map #(get-in % [:origin :format]) (:entries (:data @re-frame.db/app-db)))))`));
console.log(await ev(`(pr-str (map #(select-keys % [:id :description :amount :account-id]) (take 6 (:statement-lines (:data @re-frame.db/app-db)))))`));
console.log((await raw()).length);
await b.close();
