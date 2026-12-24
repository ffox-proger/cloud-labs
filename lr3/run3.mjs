// ЛР3 по кроках (Node.js 22+):
//   node run3.mjs                     налаштування з ../lr2, перевірка API як звичайного процесу
//   node run3.mjs key                 ключ GCP_SA_KEY у буфер обміну для Environment на Render
//   node run3.mjs render <адреса>     перевірка за адресою Render і значення Remote Config «до»
//   node run3.mjs after <адреса>      значення Remote Config «після» зміни в консолі
//   node run3.mjs cold <адреса>       пауза 21 хв і час холодного старту
// Вивід для звіту: results/output3.txt. Секрети, паролі й токени туди не потрапляють.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const WORKER = "https://lr1-patients.romaniuk-pz242.workers.dev";
const LIST = "/api/patients?species=кіт";
const COLD_WAIT_MIN = Number(process.env.COLD_WAIT_MIN ?? 21);   // Render засинає після 15 хв без запитів
let server = null;
const say = (text) => console.log(`\n=== ${text}`);
const fail = (text) => { console.error(`\nЗУПИНКА: ${text}`); server?.kill(); process.exit(1); };
const node = (...args) => {
  const r = spawnSync(process.execPath, args, { encoding: "utf8" });
  return { ok: r.status === 0, out: r.stdout.trim(), text: (r.stdout + r.stderr).trim() };
};
fs.mkdirSync("results", { recursive: true });
const FILE = "results/output3.json";
const report = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {};
const add = (title, text) => {
  report[title] = `${new Date().toISOString()}\n${text.trim()}`;
  fs.writeFileSync(FILE, JSON.stringify(report, null, 2));
  fs.writeFileSync("results/output3.txt", Object.entries(report).map(([k, v]) => `##### ${k}\n${v}\n`).join("\n"));
  console.log(text.trim());
};
const [mode = "local", arg] = process.argv.slice(2);
const url = arg?.replace(/\/$/, "");
if (["render", "after", "cold"].includes(mode) && !/^https?:\/\//.test(url ?? "")) fail(`вкажіть адресу: node run3.mjs ${mode} https://….onrender.com`);

const config = () => Object.fromEntries(fs.readFileSync("config.env", "utf8").split(/\r?\n/)
  .filter((l) => l && !l.startsWith("#")).map((l) => l.split(/=(.*)/s).slice(0, 2)));

async function health(base, path) {
  const r = await fetch(base + path, { signal: AbortSignal.timeout(180_000) });
  return { status: r.status, text: `GET ${path}: ${r.status} ${await r.text()}` };
}
// Перший запис списку кожного користувача: видно, чи є поле visits_count.
async function samples(base, key) {
  let text = "";
  for (const name of ["alice", "bob", "mod"]) {
    const t = node("check2.mjs", base, key, "--token", name);
    if (!t.ok) fail(t.text);
    const r = await fetch(base + encodeURI(`${LIST}&limit=1`), { headers: { authorization: `Bearer ${t.out}` } });
    const item = (await r.json()).items?.[0];
    text += `${name}: ${item ? `name=${item.name}, visits_count=${item.visits_count ?? "поля немає"}` : "записів немає"}\n`;
  }
  return text;
}

if (mode === "local") {
  say("1. Налаштування з ЛР2");
  for (const f of [".dev.vars", ".test-users.json", "wrangler.jsonc", "public/login.html"]) {
    if (!fs.existsSync(`../lr2/${f}`)) fail(`немає ../lr2/${f}: спершу виконайте node run2.mjs у lr2`);
    fs.copyFileSync(`../lr2/${f}`, f);
  }
  const key = fs.readFileSync("wrangler.jsonc", "utf8").match(/"FIREBASE_API_KEY": "([^"]+)"/)[1];
  if (!key.startsWith("AIza")) fail("у ../lr2/wrangler.jsonc немає справжнього apiKey");
  fs.writeFileSync("config.env", fs.readFileSync("config.env", "utf8").replace(/^FIREBASE_API_KEY=.*$/m, `FIREBASE_API_KEY=${key}`));
  for (const f of [".dev.vars", ".test-users.json"])
    if (spawnSync("git", ["check-ignore", "-q", f]).status === 1) fail(`${f} немає в .gitignore`);
  if (!fs.existsSync("node_modules/firebase-admin")
    && spawnSync("npm install @hono/node-server firebase-admin", { shell: true, stdio: "inherit" }).status !== 0) fail("npm install");

  say("2. API як звичайний процес Node.js");
  const { PORT, HEALTH_PATH } = config();
  const base = `http://localhost:${PORT}`;
  let log = "";
  server = spawn(process.execPath, ["--env-file=config.env", "--env-file=.dev.vars", "server.mjs"]);
  server.stdout.on("data", (d) => (log += d)); server.stderr.on("data", (d) => (log += d));
  let h = null;
  for (let i = 0; i < 30 && !h; i++) { await sleep(1000); h = await health(base, HEALTH_PATH).catch(() => null); }
  if (!h) fail(`сервер не запустився:\n${log}`);
  add("LOCAL START", `${log.trim()}\n${h.text}`);
  const c = node("check2.mjs", base, key);
  add("LOCAL CHECK2", c.text);
  say("3. Доступ до Remote Config");
  const rc = node("rc.mjs", base, LIST);
  console.log(rc.text);
  if (/error=/.test(rc.text)) console.log(`\n${log.split("\n").filter((l) => l.includes("Remote Config")).at(-1) ?? ""}\nДодайте акаунту lr1-api роль Firebase Remote Config Viewer (IAM) і повторіть за кілька хвилин.`);
  else if (/source=static/.test(rc.text)) console.log("\nКлюч працює, але параметра у вкладці Server ще немає (або його не опубліковано).");
  server.kill();
  say(c.ok ? "Локально все гаразд: можна робити git push і сервіс на Render" : "Є невдалі перевірки");
} else if (mode === "key") {
  const line = fs.readFileSync(".dev.vars", "utf8").split(/\r?\n/).find((l) => l.startsWith("GCP_SA_KEY="));
  const r = spawnSync("clip", { input: line.slice("GCP_SA_KEY=".length).replace(/^'(.*)'$/s, "$1"), shell: true });
  console.log(r.status === 0 ? "Ключ у буфері обміну: вставте його в Value змінної GCP_SA_KEY на Render, потім скопіюйте щось інше."
    : "Буфер обміну недоступний: скопіюйте значення GCP_SA_KEY з .dev.vars у редакторі.");
} else if (mode === "render") {
  const { HEALTH_PATH, FIREBASE_API_KEY } = config();
  say("1. Перевірка стану (сплячий сервіс прокидається до хвилини)");
  const h = await health(url, HEALTH_PATH);
  add("RENDER HEALTH", `${url}\n${h.text}`);
  if (h.status !== 200) fail("перевірка стану не дала 200");
  say("2. check2.mjs за адресою Render");
  const c = node("check2.mjs", url, FIREBASE_API_KEY);
  add("RENDER CHECK2", c.text);
  if (!c.ok) fail("пройшли не всі перевірки");
  say("3. Remote Config до зміни");
  const rc = node("rc.mjs", url, LIST);
  add("RC BEFORE", `${rc.text}\n\n${await samples(url, FIREBASE_API_KEY)}`);
  const user = rc.text.split("\n").filter((l) => /^(alice|bob|mod)/.test(l));
  const on = user.filter((l) => l.includes("=true")).length;
  if (/source=static/.test(rc.text)) console.log("\nПараметр не прочитано: перевірте вкладку Server, Publish changes і роль ключа lr1-api.");
  else if (on === 0) console.log("\nЖоден користувач не потрапив у 40 %. Напишіть Claude: потрібен тимчасовий запуск з межею 100 %.");
  else if (on === 3) console.log("\nУсі троє потрапили в 40 %. Напишіть Claude: потрібен тимчасовий запуск з межею 0 %.");
  else console.log("\nУ консолі змініть значення за замовчуванням false → true, Publish changes, зачекайте 40 с і запустіть: node run3.mjs after " + url);
} else if (mode === "after") {
  const { FIREBASE_API_KEY } = config();
  const rc = node("rc.mjs", url, LIST);
  add("RC AFTER", `${rc.text}\n\n${await samples(url, FIREBASE_API_KEY)}`);
  console.log("\nТепер поверніть у консолі значення за замовчуванням false (як у картці) і натисніть Publish changes.");
} else if (mode === "cold") {
  const { HEALTH_PATH } = config();
  say(`Пауза ${COLD_WAIT_MIN} хв: закрийте вкладки з адресами API, комп’ютер не має засинати`);
  for (let left = COLD_WAIT_MIN; left > 0; left--) { process.stdout.write(`\rлишилося ${left} хв   `); await sleep(60_000); }
  console.log();
  add("COLD RENDER", node("cold.mjs", url, HEALTH_PATH).text);
  add("COLD WORKER", node("cold.mjs", WORKER, "/login").text);
  say("Готово: надішліть results/output3.txt");
} else fail(`невідомий режим ${mode}`);
