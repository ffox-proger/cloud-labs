# ЛР1. HTTP API ветеринарної клініки

- Романюк Іван Олександрович, група ПЗ-24-2, варіант В19
- Платформа: Cloudflare Workers (JavaScript, Hono, zod, jose) і Google Cloud Firestore
- Адреса API: https://lr1-patients.romaniuk-pz242.workers.dev
- Параметри варіанта: 10 записів на сторінці, `Cache-Control: max-age=120`, 12 початкових записів

## Дані

| Колекція | Поля |
|---|---|
| `patients` | `name` рядок; `species` кіт, пес, птах або гризун; `birth_date` дата РРРР-ММ-ДД; `weight_kg` 0,05…90; `chipped` логічне; `owner_phone` рядок |
| `patients/<id>/visits` | `visited_on` дата РРРР-ММ-ДД; `diagnosis` рядок; `cost` 0…50000; `paid` логічне |

## Маршрути

| Метод і адреса | Дія | Коди |
|---|---|---|
| `GET /api/patients?species=…&limit=…&offset=…` | запит 1 | 200, 400 |
| `GET /api/patients/stats?species=…` | запит 2 | 200, 400 |
| `GET /api/patients/:id` | один пацієнт | 200, 404 |
| `GET /api/patients/:id/visits?min_cost=…` | запит 3 | 200, 400, 404 |
| `POST /api/patients` | новий пацієнт, лише з токеном | 201, 400, 401 |
| `POST /api/patients/:id/visits` | новий візит, лише з токеном | 201, 400, 401, 404 |

Інші методи дають 405, невідома адреса 404. Токен передається заголовком `Authorization: Bearer <ADMIN_TOKEN>`.

### Запит 1. Нечиповані пацієнти виду, від найважчого

`GET https://lr1-patients.romaniuk-pz242.workers.dev/api/patients?species=кіт&limit=2`

`species` обов’язковий; `limit` 1…100, без нього 10; `offset` без параметра 0. `next_offset` задає `offset` наступної сторінки, `null` означає кінець. Заголовок `x-read-count` показує кількість читань Firestore.

```json
{"items":[{"id":"…","name":"Багіра","species":"кіт","birth_date":"2015-10-06","weight_kg":5.97,"chipped":false,"owner_phone":"+380001000411"}],"next_offset":2}
```

### Запит 2. Середня маса пацієнтів виду

`GET https://lr1-patients.romaniuk-pz242.workers.dev/api/patients/stats?species=кіт`

```json
{"species":"кіт","patients":4,"avg_weight_kg":4.398}
```

`patients` — кількість пацієнтів виду, `avg_weight_kg` — середня маса в кілограмах, округлена до грама. Для виду без записів: `patients` 0, `avg_weight_kg` `null`.

### Запит 3. Неоплачені візити пацієнта, від найдорожчого

`GET https://lr1-patients.romaniuk-pz242.workers.dev/api/patients/<id>/visits?min_cost=1000`

`min_cost` необов’язковий: лишає візити вартістю не менше заданої. Без нього повертаються всі неоплачені візити.

```json
{"items":[{"id":"…","visited_on":"2026-01-11","diagnosis":"гастрит","cost":3955,"paid":false}]}
```

## Тлумачення

- «Нечиповані» — стала умова `chipped = false`, «неоплачені» — стала умова `paid = false`; параметрів для них немає.
- «Середня маса» рахується за всіма пацієнтами виду, чипованими й нечипованими.
- Пацієнти з однаковою масою впорядковані за шляхом документа, тому сторінки не перетинаються.

## Складені індекси Firestore (колекція `patients`)

1. `chipped` ↑, `species` ↑, `weight_kg` ↓, `__name__` ↓ — запит 1.
2. `species` ↑, `weight_kg` ↑, `__name__` ↑ — запит 2.

## Запуск

```
npm install
npx wrangler dev
node --env-file=.dev.vars seed.mjs http://localhost:8787 12
node --env-file=.dev.vars check.mjs http://localhost:8787
npx wrangler deploy
npx wrangler secret bulk .dev.vars
```

`.dev.vars` з `ADMIN_TOKEN` і `GCP_SA_KEY` у репозиторій не потрапляє.
