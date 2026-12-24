// Перевірка API за вимогами ЛР1: node --env-file=.dev.vars check.mjs <адреса API>
// Для кожної перевірки друкує запит, код, заголовки, тіло й висновок. Код виходу 1, якщо є невдалі.
const base = process.argv[2].replace(/\/$/, "");
let failed = 0;

async function call(method, path, { body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;
  const r = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* тіло не JSON */ }
  return { status: r.status, cache: r.headers.get("cache-control") ?? "-", reads: r.headers.get("x-read-count") ?? "-", text, json };
}

async function check(title, method, path, options, test) {
  const res = await call(method, path, options);
  let ok = false;
  try { ok = test(res); } catch { /* немає очікуваного поля */ }
  if (!ok) failed++;
  console.log(`\n# ${title}\n${method} ${path}${options.body ? "\n" + JSON.stringify(options.body) : ""}`);
  console.log(`${res.status} cache-control: ${res.cache} x-read-count: ${res.reads}\n${res.text}`);
  console.log(ok ? "→ гаразд" : "→ НЕ ЗБІГАЄТЬСЯ З ОЧІКУВАНИМ");
  return res.json;
}

const down = (list, field) => list.every((x, i) => i === 0 || list[i - 1][field] >= x[field]);
const cached = (r) => r.status === 200 && r.cache === "max-age=120";
const cat = encodeURI("species=кіт");
const TOKEN = process.env.ADMIN_TOKEN;

const p1 = await check("запит 1, перша сторінка", "GET", `/api/patients?${cat}&limit=2`, {},
  (r) => cached(r) && r.json.items.length === 2 && r.json.next_offset === 2 && Number(r.reads) >= 2 &&
    r.json.items.every((x) => x.species === "кіт" && x.chipped === false) && down(r.json.items, "weight_kg"));
await check("запит 1, друга сторінка: без повторів і пропусків", "GET", `/api/patients?${cat}&limit=2&offset=2`, {},
  (r) => cached(r) && r.json.items.length > 0 && down([...p1.items, ...r.json.items], "weight_kg") &&
    r.json.items.every((x) => !p1.items.some((y) => y.id === x.id)));
await check("запит 1 без limit: не більше 10 записів на сторінці", "GET", `/api/patients?${cat}`, {},
  (r) => cached(r) && r.json.items.length > 2 && r.json.items.length <= 10);
const id = p1.items[0].id;
await check("запит 2: середня маса виду", "GET", `/api/patients/stats?${cat}`, {},
  (r) => cached(r) && r.json.patients > 0 && r.json.avg_weight_kg > 0);
await check("запит 2 для виду без записів", "GET", `/api/patients/stats?${encodeURI("species=тхір")}`, {},
  (r) => cached(r) && r.json.patients === 0 && r.json.avg_weight_kg === null);
await check("один запис", "GET", `/api/patients/${id}`, {}, (r) => cached(r) && r.json.id === id);
const all = await check("запит 3 без параметра", "GET", `/api/patients/${id}/visits`, {},
  (r) => cached(r) && r.json.items.length === 3 && r.json.items.every((v) => v.paid === false) && down(r.json.items, "cost"));
const edge = all.items[1].cost;
await check("запит 3 з умовою", "GET", `/api/patients/${id}/visits?min_cost=${edge}`, {},
  (r) => cached(r) && r.json.items.length === 2 && r.json.items.every((v) => v.cost >= edge));
await check("запис без токена", "POST", "/api/patients", {}, (r) => r.status === 401);
await check("запис з неправильним токеном", "POST", "/api/patients", { token: "wrong", body: {} }, (r) => r.status === 401);
await check("поле не того типу", "POST", "/api/patients",
  { token: TOKEN, body: { name: "Тест", species: "кіт", birth_date: "2024-05-01", weight_kg: "важкий", chipped: false, owner_phone: "+380000000000" } },
  (r) => r.status === 400 && r.json.error.startsWith("weight_kg"));
await check("дочірній запис з полем не того типу", "POST", `/api/patients/${id}/visits`,
  { token: TOKEN, body: { visited_on: "2026-10-01", diagnosis: "огляд", cost: 300, paid: "так" } },
  (r) => r.status === 400 && r.json.error.startsWith("paid"));
await check("неіснуючий запис", "GET", "/api/patients/999999", {}, (r) => r.status === 404);
await check("запит 1 без обов’язкового параметра", "GET", "/api/patients?limit=2", {}, (r) => r.status === 400);
await check("метод, якого в API немає", "DELETE", `/api/patients/${id}`, {}, (r) => r.status === 405);

console.log(failed ? `\nНевдалих перевірок: ${failed}` : "\nУсі 15 перевірок пройдено");
process.exitCode = failed ? 1 : 0;
