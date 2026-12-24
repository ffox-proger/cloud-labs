// ЛР1, варіант В19 «Ветеринарна клініка»: Cloudflare Workers + Google Cloud Firestore.
import { Hono } from "hono";                          // маршрути
import { bearerAuth } from "hono/bearer-auth";        // перевірка заголовка Authorization: Bearer
import { validator } from "hono/validator";          // перевірка параметрів і тіла
import { object, string, number, boolean, coerce, enum as oneOf } from "zod";   // опис схем
import { firestore, fromDoc, toFields, where, and } from "./firestore.js";

const PAGE_SIZE = 10;   // «На сторінці» для В19
const MAX_AGE = 120;    // «max-age» для В19, секунди
const SPECIES = ["кіт", "пес", "птах", "гризун"];

// Дата РРРР-ММ-ДД; неіснуючі дати на зразок 2026-02-31 не проходять.
const day = () => string().refine(
  (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toJSON()?.slice(0, 10) === s,
  "очікується дата РРРР-ММ-ДД",
);

// Схеми тіла POST: поля, типи й межі з предметної області.
const Patient = object({
  name: string().min(1), species: oneOf(SPECIES), birth_date: day(),
  weight_kg: number().min(0.05).max(90), chipped: boolean(), owner_phone: string().min(1),
});
const Visit = object({
  visited_on: day(), diagnosis: string().min(1), cost: number().min(0).max(50000), paid: boolean(),
});

// Схеми параметрів адреси: coerce перетворює рядок на число, default діє, коли параметра немає.
const ListQuery = object({
  species: string().min(1),
  limit: coerce.number().int().min(1).max(100).default(PAGE_SIZE),
  offset: coerce.number().int().min(0).default(0),
});
const StatsQuery = object({ species: string().min(1) });
const VisitsQuery = object({ min_cost: coerce.number().min(0).default(0) });

// Перевірка за схемою; на помилку відповідь 400 з назвою першого неправильного поля.
const valid = (target, schema) => validator(target, (value, c) => {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    return c.json({ error: `${issue.path.join(".")}: ${issue.message}` }, 400);
  }
  return result.data;
});

const app = new Hono();                               // c.env містить секрети ADMIN_TOKEN і GCP_SA_KEY

// Успішні відповіді GET можна зберігати в кеші браузера MAX_AGE секунд.
app.use("*", async (c, next) => {
  await next();
  if (c.req.method === "GET" && c.res.status === 200) c.res.headers.set("cache-control", `max-age=${MAX_AGE}`);
});
// Запис лише з токеном; поки секрет ADMIN_TOKEN не задано, кожен POST дає 401.
app.post("/api/*", bearerAuth({ verifyToken: (token, c) => !!c.env.ADMIN_TOKEN && token === c.env.ADMIN_TOKEN }));

// Запит 1: нечиповані пацієнти заданого виду, від найважчого.
app.get("/api/patients", valid("query", ListQuery), async (c) => {
  const q = c.req.valid("query");
  const rows = await firestore(c.env, ":runQuery", {
    structuredQuery: {
      from: [{ collectionId: "patients" }],
      where: and(where("chipped", "EQUAL", false), where("species", "EQUAL", q.species)),
      // __name__ (шлях документа) задає сталий порядок для пацієнтів з однаковою масою.
      orderBy: [{ field: { fieldPath: "weight_kg" }, direction: "DESCENDING" },
                { field: { fieldPath: "__name__" }, direction: "DESCENDING" }],
      offset: q.offset, limit: q.limit,
    },
    explainOptions: { analyze: true },                // просить лічильник прочитаних документів
  });
  const items = rows.filter((r) => r.document).map((r) => fromDoc(r.document));
  const metrics = rows.find((r) => r.explainMetrics)?.explainMetrics;
  c.header("x-read-count", String(metrics?.executionStats?.readOperations ?? ""));
  // Повна сторінка означає, що далі можуть бути ще записи.
  return c.json({ items, next_offset: items.length === q.limit ? q.offset + q.limit : null });
});

// Запит 2: середня маса пацієнтів заданого виду (усіх, чипованих і ні) і їхня кількість.
app.get("/api/patients/stats", valid("query", StatsQuery), async (c) => {
  const { species } = c.req.valid("query");
  const res = await firestore(c.env, ":runAggregationQuery", {
    structuredAggregationQuery: {
      structuredQuery: { from: [{ collectionId: "patients" }], where: where("species", "EQUAL", species) },
      aggregations: [{ alias: "n", count: {} },
                     { alias: "avg", avg: { field: { fieldPath: "weight_kg" } } }],
    },
  });
  const { n, avg } = res[0].result.aggregateFields;
  const mean = avg.doubleValue ?? avg.integerValue;   // для порожньої вибірки приходить nullValue
  return c.json({
    species,
    patients: Number(n.integerValue),
    avg_weight_kg: mean === undefined ? null : Math.round(mean * 1000) / 1000,   // до грама
  });
});

// Пацієнт з :id в адресі або null.
async function getPatient(c) {
  const doc = await firestore(c.env, `/patients/${encodeURIComponent(c.req.param("id"))}`);
  return doc && fromDoc(doc);
}
const noPatient = (c) => c.json({ error: "пацієнта немає" }, 404);

app.get("/api/patients/:id", async (c) => {
  const patient = await getPatient(c);
  return patient ? c.json(patient) : noPatient(c);
});

// Запит 3: неоплачені візити пацієнта, від найдорожчого; min_cost відкидає дешевші.
app.get("/api/patients/:id/visits", valid("query", VisitsQuery), async (c) => {
  if (!(await getPatient(c))) return noPatient(c);
  const { min_cost } = c.req.valid("query");
  const rows = await firestore(c.env, `/patients/${encodeURIComponent(c.req.param("id"))}:runQuery`, {
    structuredQuery: { from: [{ collectionId: "visits" }], where: where("paid", "EQUAL", false) },
  });
  // Візитів одного пацієнта мало, тому межу й порядок задає код: складений індекс не потрібен.
  const items = rows.filter((r) => r.document).map((r) => fromDoc(r.document))
    .filter((v) => v.cost >= min_cost)
    .sort((a, b) => b.cost - a.cost);
  return c.json({ items });
});

// POST на колекцію створює документ, id призначає Firestore.
app.post("/api/patients", valid("json", Patient), async (c) => {
  const doc = await firestore(c.env, "/patients", { fields: toFields(c.req.valid("json")) });
  return c.json(fromDoc(doc), 201);
});

app.post("/api/patients/:id/visits", valid("json", Visit), async (c) => {
  if (!(await getPatient(c))) return noPatient(c);
  const doc = await firestore(c.env, `/patients/${encodeURIComponent(c.req.param("id"))}/visits`,
    { fields: toFields(c.req.valid("json")) });
  return c.json(fromDoc(doc), 201);
});

// Методи, яких в API немає: 405. Невідома адреса: 404.
app.on(["PUT", "PATCH", "DELETE"], "/api/*", (c) => c.json({ error: "метод не підтримується" }, 405));
app.notFound((c) => c.json({ error: "немає такого маршруту" }, 404));

export default app;                                   // Hono сам є обробником fetch для Cloudflare
