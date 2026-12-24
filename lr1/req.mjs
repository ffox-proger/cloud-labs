// Запит до API з виводом коду, заголовків і тіла: node req.mjs <метод> <адреса> [тіло JSON]
// Якщо запустити з --env-file=.dev.vars, POST іде з токеном ADMIN_TOKEN.
const [method, url, body] = process.argv.slice(2);
const headers = {};
if (body) headers["content-type"] = "application/json";
if (process.env.ADMIN_TOKEN) headers.authorization = `Bearer ${process.env.ADMIN_TOKEN}`;
const r = await fetch(url, { method, headers, body });
const h = (name) => r.headers.get(name) ?? "-";
console.log(`${r.status} cache-control: ${h("cache-control")} x-read-count: ${h("x-read-count")}`);
console.log(await r.text());
