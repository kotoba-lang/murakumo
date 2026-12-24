import { chromium } from "playwright-core"; import { readFile } from "node:fs/promises"; import { Site } from "../test/october-site.mts";
const root = new URL("../", import.meta.url); const text = JSON.parse(await readFile(new URL("test/fixtures/october-ledger.json", root), "utf8")).state["itonami.kaikei.v1"];
const b = await chromium.launch({ channel: "chrome" }); const s = await Site.open(await b.newContext({ locale: "ja-JP", viewport: { width: 1000, height: 700 } }), new URL("out/site/", root));
await s.page.goto("http://localhost/blank"); await s.page.evaluate((v) => localStorage.setItem("itonami.kaikei.v1", v), text); await s.load();
await s.page.screenshot({ path: new URL(".agent-output/shot.png", root).pathname }); await b.close();
