// Заповнює базу через API: node seed.mjs <адреса API> <кількість пацієнтів>
// Власник записів той, чий токен ідентичності у змінній оточення ID_TOKEN.
const base = process.argv[2];
const count = Number(process.argv[3] ?? 12);          // «Записів» для В19
const SPECIES = ["кіт", "пес", "кіт", "птах", "пес", "гризун"];   // котів і псів більше, як у клініці
const NAMES = {
  "кіт": ["Мурчик", "Сніжка", "Том", "Багіра", "Рижик", "Ліза", "Персик"],
  "пес": ["Рекс", "Бім", "Альма", "Барон", "Джек", "Найда", "Граф"],
  "птах": ["Кеша", "Ріо", "Чіка", "Гоша"],
  "гризун": ["Пушок", "Хома", "Соня", "Джеррі"],
};
// Маса: [найменша, крок, кількість кроків], кг.
const WEIGHT = { "кіт": [2.4, 0.17, 31], "пес": [3.6, 1.3, 37], "птах": [0.06, 0.05, 19], "гризун": [0.08, 0.11, 17] };
const DIAGNOSES = ["щеплення", "отит", "гастрит", "огляд", "дерматит", "перелом лапи", "стоматологія"];
const two = (n) => String(n).padStart(2, "0");        // 3 → "03"

async function post(path, body) {
  const r = await fetch(base + path, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.ID_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (r.status !== 201) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json();
}

// Усі значення обчислюються з номера i, тому дані щоразу однакові.
for (let i = 1; i <= count; i++) {
  const species = SPECIES[(i - 1) % SPECIES.length];
  const [min, step, steps] = WEIGHT[species];
  const patient = await post("/api/patients", {
    name: NAMES[species][i % NAMES[species].length],
    species,
    birth_date: `${2013 + ((i * 5) % 13)}-${two(1 + ((i * 7) % 12))}-${two(1 + ((i * 11) % 28))}`,
    weight_kg: Math.round((min + step * ((i * 7) % steps)) * 1000) / 1000,
    chipped: i % 5 === 4,                             // кожен п’ятий чипований: до запиту 1 не входить
    owner_phone: `+38000${String(1000000 + i * 137)}`,   // вигадані номери
  });
  for (let k = 0; k < 4; k++) {                       // чотири візити на пацієнта
    await post(`/api/patients/${patient.id}/visits`, {
      visited_on: `2026-${two(1 + ((i + k * 3) % 12))}-${two(5 + ((i + k) % 20))}`,
      diagnosis: DIAGNOSES[(i + k * 2) % DIAGNOSES.length],
      cost: 250 + ((i * 370 + k * 865) % 4200),       // 250…4449 грн
      paid: k === 1,                                  // один з чотирьох оплачено: до запиту 3 не входить
    });
  }
}
console.log(`створено ${count} пацієнтів і ${count * 4} візитів`);
