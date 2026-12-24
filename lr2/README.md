# ЛР2. API ветеринарної клініки з входом користувачів

- Романюк Іван Олександрович, група ПЗ-24-2, варіант В19
- Адреса API: https://lr1-patients.romaniuk-pz242.workers.dev
- Сторінка входу: https://lr1-patients.romaniuk-pz242.workers.dev/login
- Платформа: Cloudflare Workers (JavaScript) і Google Cloud Firestore, вхід через Firebase Authentication
- Модель доступу: **лише власник**

Кожен запит до `/api/*` несе токен ідентичності: `Authorization: Bearer <ID token>`. API бере `uid` лише з токена, перевіреного у Firebase. Кожна відповідь має `Cache-Control: no-store`.

## Маршрути й коди

| Маршрут | Без токена | Власник | Інший користувач |
|---|---|---|---|
| `GET /api/patients?species=…&limit=…&offset=…` | 401 | 200, лише свої | 200, лише свої |
| `GET /api/patients/stats?species=…` | 401 | 200, лише свої | 200, лише свої |
| `GET /api/patients/stats?patient_id=…` | 401 | 200 | 403 |
| `GET /api/patients/:id` | 401 | 200 | 403 |
| `PATCH /api/patients/:id` | 401 | 200 | 403 |
| `POST /api/patients` | 401 | 201 | 201, власником стає автор запиту |
| `GET /api/patients/:id/visits?min_cost=…` | 401 | 200 | 403 |
| `POST /api/patients/:id/visits` | 401 | 201 | 403 |

Неправильні дані дають 400, чужий `owner_uid` у тілі 403, неіснуючий пацієнт 404, `PUT` і `DELETE` 405. Ролей у цій моделі немає, тому модератор є звичайним користувачем.

## Особливості варіанта

- Запит 2 рахує середню масу **своїх** пацієнтів виду. Вид задають параметром `species` або через свого пацієнта параметром `patient_id`.
- Картка варіанта не називає методу зміни, тому вибрано `PATCH /api/patients/:id`: він змінює лише передані поля, `owner_uid` змінити не можна.
- Записи ЛР1 не мають `owner_uid`, тому їх не бачить ніхто.

## Складені індекси Firestore (колекція `patients`)

1. Запит 1: `chipped`, `species`, `owner_uid` ↑, `weight_kg` ↓.
2. Запит 2: `species`, `owner_uid`, `weight_kg` ↑.

## Запуск

```
npm install
npx wrangler dev
node check2.mjs http://localhost:8787 <apiKey>
npx wrangler deploy
```

`run2.mjs` виконує ці кроки разом. `.dev.vars` (ключ `GCP_SA_KEY`) і `.test-users.json` (паролі тестових користувачів) у репозиторій не потрапляють.
