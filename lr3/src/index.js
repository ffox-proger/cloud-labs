// ЛР2, варіант В19 «Ветеринарна клініка»: вхід користувачів, модель доступу «лише власник».
import { Hono } from "hono";                          // маршрути
import { validator } from "hono/validator";          // перевірка параметрів і тіла
import { object, string, number, boolean, coerce, enum as oneOf } from "zod";   // опис схем
import { firestore, fromDoc, toFields, where, and } from "./firestore.js";
import { userFromRequest } from "./auth.js";          // uid з токена ідентичності або відповідь 401

const PAGE_SIZE = 10;   // «На сторінці» для В19
const SPECIES = ["кіт", "пес", "птах", "гризун"];
// id з адреси йде в шлях запиту Firestore: лише літери, цифри, _ і -, тож «/» і «..» шлях не змінюють.
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

// Дата РРРР-ММ-ДД; неіснуючі дати на зразок 2026-02-31 не проходять.
const day = () => string().refine(
  (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toJSON()?.slice(0, 10) === s,
  "очікується дата РРРР-ММ-ДД",
);

// Схеми тіла POST: поля, типи й межі з предметної області.
// owner_uid необов’язковий: справжнє значення сервер бере з токена.
const Patient = object({
  name: string().min(1), species: oneOf(SPECIES), birth_date: day(),
  weight_kg: number().min(0.05).max(90), chipped: boolean(), owner_phone: string().min(1),
  owner_uid: string().optional(),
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
// Вид задають прямо (species) або через свого пацієнта (patient_id).
const StatsQuery = object({ species: string().min(1).optional(), patient_id: string().optional() })
  .refine((q) => q.species || q.patient_id, { path: ["species"], message: "потрібен species або patient_id" });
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

const app = new Hono();                               // c.env містить секрет GCP_SA_KEY і змінну FIREBASE_API_KEY

// Відповідь залежить від того, хто питає, тому жоден кеш її не зберігає.
app.use("*", async (c, next) => {
  await next();
  c.res.headers.set("cache-control", "no-store");
});
// Автентифікація: кожен маршрут API лише з дійсним токеном; uid далі доступний як c.get("uid").
app.use("/api/*", async (c, next) => {
  const user = await userFromRequest(c.req.raw, c.env);
  if (!user.uid) return c.json({ error: user.error }, user.status);
  c.set("uid", user.uid);
  await next();
});

// Пацієнт з заданим id або null.
async function getPatient(c, id = c.req.param("id")) {
  if (!ID_PATTERN.test(id ?? "")) return null;
  const doc = await firestore(c.env, `/patients/${id}`);
  return doc && fromDoc(doc);
}
// Авторизація «лише власник»: 404, якщо пацієнта немає; 403, якщо він чужий; null, якщо доступ є.
const deny = (c, patient) => (!patient ? c.json({ error: "пацієнта немає" }, 404)
  : patient.owner_uid === c.get("uid") ? null
  : c.json({ error: "чужий пацієнт" }, 403));
// Умова «лише свої» для списку й статистики: чужих документів база не повертає.
const own = (c) => where("owner_uid", "EQUAL", c.get("uid"));

// Запит 1: свої нечиповані пацієнти заданого виду, від найважчого.
app.get("/api/patients", valid("query", ListQuery), async (c) => {
  const q = c.req.valid("query");
  const rows = await firestore(c.env, ":runQuery", {
    structuredQuery: {
      from: [{ collectionId: "patients" }],
      where: and(where("chipped", "EQUAL", false), where("species", "EQUAL", q.species), own(c)),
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

// Запит 2: середня маса своїх пацієнтів заданого виду і їхня кількість.
app.get("/api/patients/stats", valid("query", StatsQuery), async (c) => {
  let { species, patient_id } = c.req.valid("query");
  if (patient_id) {                                   // вид беремо з пацієнта, чужий пацієнт дає 403
    const patient = await getPatient(c, patient_id);
    const denied = deny(c, patient);
    if (denied) return denied;
    species = patient.species;
  }
  const res = await firestore(c.env, ":runAggregationQuery", {
    structuredAggregationQuery: {
      structuredQuery: { from: [{ collectionId: "patients" }], where: and(where("species", "EQUAL", species), own(c)) },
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

app.get("/api/patients/:id", async (c) => {
  const patient = await getPatient(c);
  return deny(c, patient) ?? c.json(patient);
});

// Запит 3: неоплачені візити пацієнта, від найдорожчого; min_cost відкидає дешевші.
app.get("/api/patients/:id/visits", valid("query", VisitsQuery), async (c) => {
  const denied = deny(c, await getPatient(c));
  if (denied) return denied;
  const { min_cost } = c.req.valid("query");
  const rows = await firestore(c.env, `/patients/${c.req.param("id")}:runQuery`, {
    structuredQuery: { from: [{ collectionId: "visits" }], where: where("paid", "EQUAL", false) },
  });
  // Візитів одного пацієнта мало, тому межу й порядок задає код: складений індекс не потрібен.
  const items = rows.filter((r) => r.document).map((r) => fromDoc(r.document))
    .filter((v) => v.cost >= min_cost)
    .sort((a, b) => b.cost - a.cost);
  return c.json({ items });
});

// POST на колекцію створює документ, id призначає Firestore. Власник лише з токена:
// інший owner_uid у тілі є спробою створити запис від чужого імені.
app.post("/api/patients", valid("json", Patient), async (c) => {
  const b = c.req.valid("json");
  if (b.owner_uid !== undefined && b.owner_uid !== c.get("uid")) return c.json({ error: "owner_uid не ваш" }, 403);
  const doc = await firestore(c.env, "/patients", { fields: toFields({ ...b, owner_uid: c.get("uid") }) });
  return c.json(fromDoc(doc), 201);
});

// PATCH змінює лише передані поля свого пацієнта; owner_uid не змінюється ніколи.
app.patch("/api/patients/:id", valid("json", Patient.partial()), async (c) => {
  const denied = deny(c, await getPatient(c));
  if (denied) return denied;
  const { owner_uid, ...b } = c.req.valid("json");
  const names = Object.keys(b);
  if (!names.length) return c.json({ error: "немає полів для зміни" }, 400);
  const mask = names.map((name) => `updateMask.fieldPaths=${name}`).join("&");
  const doc = await firestore(c.env, `/patients/${c.req.param("id")}?${mask}`, { fields: toFields(b) }, "PATCH");
  return c.json(fromDoc(doc));
});

app.post("/api/patients/:id/visits", valid("json", Visit), async (c) => {
  const denied = deny(c, await getPatient(c));
  if (denied) return denied;
  const doc = await firestore(c.env, `/patients/${c.req.param("id")}/visits`,
    { fields: toFields(c.req.valid("json")) });
  return c.json(fromDoc(doc), 201);
});

// Методи, яких в API немає: 405. Невідома адреса: 404.
app.on(["PUT", "DELETE"], "/api/*", (c) => c.json({ error: "метод не підтримується" }, 405));
app.notFound((c) => c.json({ error: "немає такого маршруту" }, 404));

export default app;                                   // Hono сам є обробником fetch для Cloudflare
