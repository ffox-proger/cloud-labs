// ЛР2 однією командою: node run2.mjs <apiKey вебзастосунку Firebase>
// Заповнює налаштування, перевіряє API локально, після згоди розгортає його за адресою ЛР1 і перевіряє там.
// Вивід для звіту: results/output2.txt. Секрети, паролі й токени туди не потрапляють.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createInterface } from "node:readline/promises";
import { setTimeout as sleep } from "node:timers/promises";

const REMOTE = "https://lr1-patients.romaniuk-pz242.workers.dev";
const LOCAL = "http://localhost:8787";
const say = (text) => console.log(`\n=== ${text}`);
const fail = (text) => { console.error(`\nЗУПИНКА: ${text}`); stopDev(); process.exit(1); };
const shell = (line) => spawnSync(line, { shell: true, stdio: "inherit" }).status === 0;
const node = (args, env = {}) => {
  const r = spawnSync(process.execPath, args, { encoding: "utf8", env: { ...process.env, ...env } });
  return { ok: r.status === 0, out: r.stdout.trim(), text: (r.stdout + r.stderr).trim() };
};
const report = {};
const FILE = "results/output2.json";
const add = (title, text) => {
  report[title] = text.trim();
  fs.writeFileSync(FILE, JSON.stringify(report, null, 2));
  fs.writeFileSync("results/output2.txt", Object.entries(report).map(([k, v]) => `##### ${k}\n${v}\n`).join("\n"));
  console.log(text.trim());
};
async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(question)).trim().toLowerCase();
  rl.close();
  return answer;
}
let dev = null;
function stopDev() {
  if (!dev) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(dev.pid), "/T", "/F"]);
  else try { process.kill(-dev.pid); } catch { /* уже зупинено */ }
  dev = null;
}
async function waitFor(url, test, what, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { if (await test(await fetch(url))) return; } catch { /* ще не слухає */ }
    await sleep(2000);
  }
  fail(`${what}: немає очікуваної відповіді`);
}

say("1. Налаштування");
const KEY = process.argv[2];
if (!/^AIza[\w-]{30,}$/.test(KEY ?? "")) fail("вкажіть apiKey з firebaseConfig: node run2.mjs AIza…");
fs.mkdirSync("results", { recursive: true });
if (fs.existsSync(FILE)) Object.assign(report, JSON.parse(fs.readFileSync(FILE, "utf8")));
if (!fs.existsSync(".dev.vars")) {                    // ключ lr1-api з ЛР1, без рядка ADMIN_TOKEN
  if (!fs.existsSync("../lr1/.dev.vars")) fail("немає ../lr1/.dev.vars з ключем сервісного акаунта");
  const line = fs.readFileSync("../lr1/.dev.vars", "utf8").split(/\r?\n/).find((l) => l.startsWith("GCP_SA_KEY="));
  if (!line) fail("у ../lr1/.dev.vars немає GCP_SA_KEY");
  fs.writeFileSync(".dev.vars", line + "\n");
}
process.loadEnvFile(".dev.vars");
const project = JSON.parse(process.env.GCP_SA_KEY).project_id;
const edit = (file, pairs) => {
  let text = fs.readFileSync(file, "utf8");
  for (const [from, to] of pairs) text = text.replace(from, () => to);
  fs.writeFileSync(file, text);
};
edit("wrangler.jsonc", [[/("FIREBASE_API_KEY": )"[^"]*"/, `"FIREBASE_API_KEY": "${KEY}"`]]);
edit("public/login.html", [[/apiKey: "[^"]*"/, `apiKey: "${KEY}"`],
  [/authDomain: "[^"]*"/, `authDomain: "${project}.firebaseapp.com"`], [/projectId: "[^"]*"/, `projectId: "${project}"`]]);
for (const f of [".dev.vars", ".test-users.json"])
  if (spawnSync("git", ["check-ignore", "-q", f]).status === 1) fail(`${f} немає в .gitignore`);
console.log(`проєкт Firebase: ${project}`);
if (!fs.existsSync("node_modules/hono") && !shell("npm install")) fail("npm install");

say("2. Тестові користувачі");
// Цей прохід лише створює alice, bob і mod або входить ними: сервера немає, тому помилка з’єднання очікувана.
node(["check2.mjs", "http://localhost:9", KEY]);
const token = (name) => {
  const r = node(["check2.mjs", LOCAL, KEY, "--token", name]);
  if (!r.ok) fail(`${r.text}\nПеревірте, що в Firebase → Authentication увімкнено Email/Password і apiKey правильний`);
  return r.out;
};
const alice = token("alice");
console.log("alice, bob і mod готові");

say("3. Складені індекси з owner_uid");
const { default: app } = await import("./src/index.js");
const env = { GCP_SA_KEY: process.env.GCP_SA_KEY, FIREBASE_API_KEY: KEY };
const cat = encodeURIComponent("кіт");
for (const path of [`/api/patients?species=${cat}`, `/api/patients/stats?species=${cat}`]) {
  let shown = "", errors = 0;
  for (;;) {
    let error = "";
    const original = console.error;
    console.error = (e) => { error += e?.message ?? e; };
    const r = await app.fetch(new Request(`http://localhost${path}`, { headers: { authorization: `Bearer ${alice}` } }), env);
    console.error = original;
    if (r.status === 200) { console.log(`${path}: гаразд`); break; }
    const link = error.match(/https:\/\/console\.firebase\.google\.com[^\s"\\]+/)?.[0];
    if (link && link !== shown) {
      shown = link;
      console.log(`Потрібен індекс. Відкрийте посилання в браузері й натисніть Save:\n${link}\nСкрипт сам дочекається готовності.`);
    } else if (!link && ++errors > 20) fail(error || await r.text());
    await sleep(15000);
  }
}

say("4. Перевірка локально (wrangler dev)");
dev = spawn("npx wrangler dev --port 8787", { shell: true, stdio: ["ignore", "ignore", "inherit"], detached: process.platform !== "win32" });
await waitFor(`${LOCAL}/api/patients`, (r) => r.status === 401, "wrangler dev");
const local = node(["check2.mjs", LOCAL, KEY]);
add("CHECK2 LOCAL", local.text);
stopDev();
if (!local.ok) fail("локально пройшли не всі перевірки, розгортання не виконано");

say("5. Розгортання");
console.log(`Розгортання ЛР2 замінить API ЛР1 за адресою ${REMOTE}: читання без входу перестане працювати.`);
console.log("Методичка радить робити це після захисту ЛР1.");
if (!["y", "yes", "т", "так"].includes(await ask("Розгорнути зараз? (y/n): "))) {
  console.log("Розгортання відкладено. Локальну частину зроблено; пізніше запустіть цю саму команду ще раз.");
  process.exit(0);
}
if (!shell("npx wrangler deploy")) fail("npx wrangler deploy");
console.log("\nВидалення секрету ADMIN_TOKEN (на запитання відповісти y; якщо його вже немає, помилка нормальна):");
shell("npx wrangler secret delete ADMIN_TOKEN");
await waitFor(`${REMOTE}/api/patients`, (r) => r.status === 401 && r.headers.get("cache-control") === "no-store", "нова версія API");
await sleep(10000);

say("6. Перевірка за адресою workers.dev");
const remote = node(["check2.mjs", REMOTE, KEY]);
add("CHECK2 REMOTE", `${new Date().toISOString()}\n${remote.text}`);

say("7. Записи alice і межа доступу");
const tokens = { alice: token("alice"), bob: token("bob"), mod: token("mod") };
if (!report["SEED"]) {
  const s = node(["seed.mjs", REMOTE, "12"], { ID_TOKEN: tokens.alice });
  if (!s.ok) fail(s.text);
  // По одному пацієнту bob і mod: у ЛР3 на їхніх списках видно параметр Remote Config.
  for (const name of ["bob", "mod"]) {
    const one = node(["seed.mjs", REMOTE, "1"], { ID_TOKEN: tokens[name] });
    if (!one.ok) fail(one.text);
    s.text += `\n${name}: ${one.text}`;
  }
  add("SEED", `alice: ${s.text}`);
}
let own = "";
for (const [name, t] of Object.entries(tokens)) {
  const r = await fetch(`${REMOTE}/api/patients/stats?species=${cat}`, { headers: { authorization: `Bearer ${t}` } });
  own += `${name}: ${r.status} ${await r.text()}\n`;
}
add("STATS OWN", own);
const page = await fetch(`${REMOTE}/login`);
add("LOGIN", `GET /login: ${page.status} ${page.headers.get("content-type")}`);
const anon = await fetch(`${REMOTE}/api/patients?species=${cat}`);
add("ANON", `GET /api/patients?species=кіт без токена: ${anon.status} cache-control: ${anon.headers.get("cache-control")}\n${await anon.text()}`);
say(remote.ok ? "Готово: 24 з 24 локально і за адресою API. Вивід у results/output2.txt" : "Є невдалі перевірки, див. results/output2.txt");
