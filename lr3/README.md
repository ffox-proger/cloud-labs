# ЛР3. API ветеринарної клініки в контейнері

- Романюк Іван Олександрович, група ПЗ-24-2, варіант В19
- Адреса сервісу Render: https://lr3-patients.onrender.com
- Worker з ЛР2 для порівняння: https://lr1-patients.romaniuk-pz242.workers.dev
- Платформа: Render Free (Docker), JavaScript, Google Cloud Firestore, Firebase Authentication, Remote Config

Код API (`src`) той самий, що в ЛР2: модель доступу «лише власник», маршрути й коди описано в [../lr2/README.md](../lr2/README.md).

## Що додано

| Файл | Призначення |
|---|---|
| `server.mjs` | адаптер: HTTP-сервер Node.js викликає той самий обробник `fetch`, що й Cloudflare |
| `remote-config.js` | читає параметр Remote Config і додає заголовок `x-rc` |
| `Dockerfile`, `.dockerignore` | образ без секретів, процес від користувача `node` |
| `config.env` | значення картки: порт, шлях перевірки стану, параметр, маршрут списку |

## Remote Config

Параметр `show_visits_count` (Boolean, шаблон Server): за замовчуванням `false`, за умовою User in random percentage 0–40 % `true`. За значення `true` кожен пацієнт у списку отримує поле `visits_count`: кількість неоплачених візитів (запит 3).

## Запуск

```
npm install
node --env-file=config.env --env-file=.dev.vars server.mjs
node check2.mjs http://localhost:8081 <apiKey>
```

На Render секрет `GCP_SA_KEY` задано змінною середовища, порт дає платформа (`PORT=10000`).
