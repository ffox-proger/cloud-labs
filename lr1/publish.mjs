// Публікація й вимір ЛР1 однією командою (Node.js 22+):
//   node publish.mjs "C:\Users\...\Downloads\ключ.json"   перший запуск, з ключем сервісного акаунта
//   node publish.mjs                                       повторний запуск, .dev.vars уже є
// Весь вивід перевірок складається в results/output.txt; секрети туди не потрапляють.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { createInterface } from "node:readline/promises";
import { setTimeout as sleep } from "node:timers/promises";

const say = (text) => console.log(`\n=== ${text}`);
const fail = (text) => { console.error(`\nЗУПИНКА: ${text}`); process.exit(1); };
// npm і npx у Windows є файлами .cmd, тому їх запускає оболонка.
const shell = (line, env = {}) => spawnSync(line, { shell: true, stdio: "inherit", env: { ...process.env, ...env } }).status === 0;
const must = (line, env) => shell(line, env) || fail(`команда «${line}» завершилася з помилкою`);
const report = [];
const add = (title, text) => { report.push(`##### ${title}\n${text.trim()}\n`); console.log(text.trim()); };
// Запуск сусіднього скрипту з токеном з .dev.vars і збереженням виводу.
function script(...args) {
  const r = spawnSync(process.execPath, ["--env-file=.dev.vars", ...args], { encoding: "utf8" });
  return { ok: r.status === 0, text: r.stdout + r.stderr };
}

if (Number(process.versions.node.split(".")[0]) < 22) fail("потрібна Node.js 22 або новіша");
fs.mkdirSync("results", { recursive: true });

say("1. Бібліотеки");
if (!fs.existsSync("node_modules/hono")) must("npm install hono zod jose");
if (!fs.existsSync("node_modules/wrangler")) must("npm install --save-dev wrangler");

say("2. Секрети");
if (!fs.existsSync(".dev.vars")) {
  const path = process.argv[2];
  if (!path) fail("перший запуск: вкажіть шлях до файлу ключа сервісного акаунта");
  const key = JSON.parse(fs.readFileSync(path, "utf8"));
  if (key.type !== "service_account") fail("це не файл ключа сервісного акаунта");
  fs.writeFileSync(".dev.vars", `ADMIN_TOKEN=${randomBytes(32).toString("base64url")}\nGCP_SA_KEY='${JSON.stringify(key)}'\n`);
  console.log(`.dev.vars створено; тепер видаліть файл ключа: ${path}`);
}
process.loadEnvFile(".dev.vars");
const env = { ADMIN_TOKEN: process.env.ADMIN_TOKEN, GCP_SA_KEY: process.env.GCP_SA_KEY };

say("3. Firestore: доступ і складені індекси");
const { default: app } = await import("./src/index.js");
const cat = encodeURIComponent("кіт");
for (const path of [`/api/patients?species=${cat}`, `/api/patients/stats?species=${cat}`]) {
  let shown = "";
  for (let attempt = 0; ; attempt++) {
    let error = "";
    const original = console.error;
    console.error = (e) => { error += e?.message ?? e; };   // Hono пише сюди текст помилки 500
    const r = await app.fetch(new Request(`http://localhost${path}`), env);
    console.error = original;
    if (r.status === 200) { console.log(`${path}: гаразд`); break; }
    const link = error.match(/https:\/\/console\.firebase\.google\.com[^\s"\\]+/)?.[0];
    if (link && link !== shown) {
      shown = link;
      console.log(`Потрібен індекс. Відкрийте посилання в браузері з тим самим Google-акаунтом і натисніть Save:\n${link}\nСкрипт сам дочекається готовності (3–5 хв).`);
    } else if (!link && attempt >= 20) fail(error);
    else if (!link) console.log(`Firestore ще не відповідає: ${error.slice(0, 200)}`);
    await sleep(15000);
  }
}

say("4. Cloudflare: вхід, розгортання, секрети");
const who = spawnSync("npx wrangler whoami", { shell: true, encoding: "utf8" });
if (who.status !== 0 || /not authenticated/i.test(who.stdout + who.stderr)) must("npx wrangler login");
fs.rmSync("results/deploy.ndjson", { force: true });
must("npx wrangler deploy", { WRANGLER_OUTPUT_FILE_PATH: "results/deploy.ndjson" });
must("npx wrangler secret bulk .dev.vars");
let base = fs.existsSync("results/deploy.ndjson")
  ? fs.readFileSync("results/deploy.ndjson", "utf8").match(/https?:\/\/[^"\s]*(workers\.dev|localhost:\d+)/)?.[0] : null;
if (!base) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  base = (await rl.question("Адреса API з виводу deploy (https://….workers.dev): ")).trim().replace(/\/$/, "");
  rl.close();
}
console.log(`Адреса API: ${base}`);

say("5. Очікування адреси");
let total = null;
for (let i = 0; i < 40 && total === null; i++) {
  try {
    let sum = 0;
    for (const s of ["кіт", "пес", "птах", "гризун"]) {
      const r = await fetch(`${base}/api/patients/stats?species=${encodeURIComponent(s)}`);
      if (r.status !== 200) throw new Error(String(r.status));
      sum += (await r.json()).patients;
    }
    total = sum;
  } catch (e) { console.log(`ще не готово (${e.message})`); await sleep(10000); }
}
if (total === null) fail("API не відповідає; причину покаже npx wrangler tail");
console.log(`Пацієнтів у базі: ${total}`);

say("6. 12 записів і перевірки");
add("ВЕРСІЇ", `${new Date().toISOString()}\nadresa: ${base}\nnode ${process.version}\n${spawnSync("npx wrangler --version", { shell: true, encoding: "utf8" }).stdout.trim()}`);
if (total === 0) { const s = script("seed.mjs", base, "12"); add("SEED 12", s.text); if (!s.ok) fail("seed.mjs"); total = 12; }
const checks = script("check.mjs", base);
add("CHECK", checks.text);

say("7. Вигляд ззовні");
const host = new URL(base).host;
const ns = spawnSync("nslookup", [host]);
add("NSLOOKUP", new TextDecoder(process.platform === "win32" ? "ibm866" : "utf-8").decode(ns.stdout ?? Buffer.alloc(0)) || "nslookup недоступний");
try {
  const { resolve4 } = await import("node:dns/promises");
  const [ip] = await resolve4(host);
  const d = await (await fetch(`https://rdap-bootstrap.arin.net/bootstrap/ip/${ip}`)).json();
  add("RDAP", `${ip}: ${d.name}`);
} catch (e) { add("RDAP", `не вдалося: ${e.message}`); }
const list = await (await fetch(`${base}/api/patients?species=${cat}`)).json();
const curl = spawnSync(process.platform === "win32" ? "curl.exe" : "curl", ["-si", `${base}/api/patients/${list.items[0].id}`], { encoding: "utf8" });
add("CURL", curl.stdout || "curl недоступний");

say("8. Вимір квоти на 200 записах");
if (total < 200) { const s = script("seed.mjs", base, String(200 - total)); add(`SEED ${200 - total}`, s.text); if (!s.ok) fail("seed.mjs"); }
let lines = "";
for (const offset of [0, 10, 20, 30, 40]) {
  const r = await fetch(`${base}/api/patients?species=${cat}&limit=10&offset=${offset}`);
  const items = (await r.json()).items.length;
  lines += `offset=${offset}: ${r.status} x-read-count: ${r.headers.get("x-read-count")} записів: ${items}\n`;
}
add("READS", lines);
add("STATS 200", await (await fetch(`${base}/api/patients/stats?species=${cat}`)).text());

fs.writeFileSync("results/output.txt", report.join("\n"));
fs.writeFileSync("README.md", fs.readFileSync("README.md", "utf8").replaceAll("https://<адреса>", base));
say(checks.ok ? "Готово: усі перевірки пройдено, вивід у results/output.txt" : "Є невдалі перевірки, див. results/output.txt");
