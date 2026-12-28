# DivOS

Тактическая РПГ в духе **Divinity: Original Sin 2 / Baldur's Gate 3** — изометрия,
очка действий, **система элементальной физики** (комбинации стихий и
интерактивная местность) и встроенный **LLM-мастер**, который ведёт мир,
сюжет и врагов.

Графика простая трёхмерная (коробки и капсулы на Three.js): это прототип ядра, а не AAA-проект. Правила боя не зависят от движка картинки, чтобы позже заменить вид на клиент для Steam.

## Что внутри

- **Изометрический тактик** — движение, атака, заклинания, 3 действия (АП) в ход.
- **Физика стихий** (как в DOS2): нанесите один элемент, потом второй на ту же клетку.
  - Огонь + Вода = **Пар** (обзор падает, огонь бьёт в 2 раза сильнее)
  - Огонь + Нефть = **Взрыв** (масштабный урон, отбрасывание, ломает хрупкие предметы)
  - Вода + Электричество = **Молния** (цепь по врагам, оглушение)
  - Огонь + Яд = **Токсичное облако** (постоянный урон)
  - Вода + Земля = **Грязь** (замедление)
  - Земля + Огонь = **Лава** (горит несколько раундов)
  - Вода + Лёд = **Ледяная корка** (заморозка)
  - Воздух + Вода = **Туман**, Воздух + Земля = **Вихрь** (отбрасывание)
  - Электричество + Нефть = **Взрыв**
- **Интерактивная местность**: разрушаемые ящики, бочки с нефтью (взрываются),
  лужи, лед, мосты.
- **Дружественный огонь**: AoE-заклинания, комбо и взрывы бьют всех в зоне,
  включая союзников. Кастер защищён только на своей клетке, цепная молния
  прыгает только по врагам, а ИИ врагов не накрывает своих.
- **LLM-мастер**: управляет врагами и сюжетом, отвечает на вопросы.
  Запускается **локально** (Ollama / LM Studio / llama.cpp / vLLM).
  Если LLM недоступен — работает **встроенный сценарный мастер**, игра остаётся играбельной.
- **Классы**: Воин, Маг, Трикстер. Уровни, опыт, изучение новых заклинаний.

## Архитектура: C# Core как источник истины

**Игровая логика живет в `csharp/DivOS.Core`** (`netstandard2.1`, C# 9) — чистый C# без зависимостей от Blazor, ASP.NET, браузера и `UnityEngine`. Это обеспечивает переносимость в Unity.

Legacy JS-ядро (`js/world.js`, `js/actors.js`, `js/combat.js`, `js/physics.js`, `js/dm.js`, старый редактор и нейросеть) **удалено** на этапе 1 рефакторинга. Единственный источник игровых правил — C# Core; JS отвечает только за рендер, ввод и UI.

**Blazor WASM** (`csharp/DivOS.Web`) компилирует Core в WASM для браузера. Статические ассеты (`js/`, `assets/`, `audio/`) материализуются в `wwwroot/` через MSBuild target `MaterializeLinkedWwwroot` перед сборкой.

### Навигация 3.0 (Meters-Primary)

- `Actor.PosFx/PosFy` (`double`) — единственное первичное хранилище позиции актёра в метрах доски.
- `Mx/My` (микро-узлы) и `X/Y` (якорная клетка) — производные дискретизации, синхронизируемые через `SyncMicro()` и `SetPos()`.
- Прямая математика координат вроде `(Mx - 1) / 3.0` **запрещена** вне `MicroGrid.cs` (охраняется xUnit grep-гвардом `RefactorTests`).
- `Navigation.MicroZone` использует Дейкстру от точки стояния в метрах доски.
- Единый валидатор: `MicroZone.CanLand(fx, fy, world, self)` проверяет диски полей минус дыры/радиус плюс вакантность целевой клетки.
- Плагин `Navigation.NavDisc` поддерживает `Micro333` (3 подклетки/метр, ⅓ м) и `Dense025` (4 подклетки/метр, 0.25 м) под одной логикой.
- Кэш зон в `World.Navigation.cs` (`_zoneCache` по ключу «актёр, позиция, бюджет, discId») инвалидируется бампом `NavVersion`.

### Экологическая физика (Идеи 1–3, выполнены в Core)

- `World.PropagateFields()`: распространение огня к маслу/кустам/ящикам, вода течёт вниз по рельефу или распространяется, лава плавит лед в воду и испаряет воду в пар, облако яда дрейфует с `World.Wind`, лед тает рядом с теплом.
- `World.TickWeather()`: 6 состояний погоды (`clear`, `rain`, `storm`, `drought`, `fog`, `snow`) вызывают динамические изменения полей/статусов.
- `CreatureTemplate.OnHitField` и `CreatureTemplate.OnDeath`: элементальные прислужники (`fire_elemental`, `water_elemental`, `poison_elemental`) создают стихийные поля при ударе и при смерти.

### Вертикальность (§5А Climb 1А, в работе)

- `World.CanClimb(x, y)`: проверяет `t.Tile.Solid == true`, `!t.Tile.Destructible` и отсутствие оккупанта.
- `Combat.DoClimb(actor, x, y)`: перемещает актёра на вершину препятствия за 1 АП.
- `Combat.ClickMoveOrAttack`: проверяет `hop == 1 && World.CanClimb(x, y) && HasStickyGloves(actor)`.
- `GameOptions.StickyGloves` / `actor.Items["stickyGloves"]`.

## Запуск

**Онлайн (прод):** https://yawo-hse.github.io/DivOS/csharp/ → Blazor при каждом merge в **`main`** (сборка `m<N>`).

**Превью ветки `dev`:** [fast](https://yawo-hse.github.io/DivOS/preview/fast/csharp/) (сборка без ожидания тестов в деплое) и [green](https://yawo-hse.github.io/DivOS/preview/green/csharp/) (тесты перед выкладкой). Подробности — [AGENTS.md](AGENTS.md).

**Локально (Blazor WASM):**
```bash
dotnet run --project csharp/DivOS.Web
```
Профиль `http` → `http://localhost:5069` (см. `launchSettings.json`). После правок **`DivOS.Core`** перезапустите dev-сервер или используйте `dotnet watch run --project csharp/DivOS.Web` — иначе браузер может запросить новый `_framework/*.pdb`/`*.wasm`, а Kestrel ещё отдаёт старый набор (ошибка `Failed to fetch` при старте).

**Локально (JS-прототип, заморожен):**
```bash
python3 -m http.server 8000 --bind 0.0.0.0
```
Открой `http://localhost:8000`.

## LLM-мастер

Открой окно **LLM** (кнопка в шапке) и настрой:

- **Провайдер**: `Ollama` (default `http://localhost:11434`) или OpenAI-совместимый.
- **Модель**: например `llama3.1:8b`.

Условия:
- LLM должен запускаться **на той же машине**, где играет браузер (обращение к `localhost`). Программа **не обращается в интернет**.
- На онлайн-версии (GitHub Pages, HTTPS) браузер может блокировать запросы к `http://localhost` как mixed content — тогда мастер уйдёт во встроенного нарратора. Для LLM надёжнее играть с локальной копии по `http://localhost`.
- Минимально подходящие модели: 7–14 Б кроме фактов, с поддержкой JSON. Хорошо подходит Llama 3.x, Qwen2.5, Mistral.
- Мастер получает состояние мира и должен выдать JSON: `{"narration": "...", "actions": [...], "event": {...}}`. Невалидные действия отбрасываются — за них запускается стандартный ИИ.

Без LLM мастер автоматически переключается на встроенного нарратора.

## Управление

- Клик по клетке — перемещение / атака / применение выбранного заклинания.
- Правая кнопка — облёт камеры, Shift+правая кнопка и WASD — сдвиг, колесо — масштаб, Q/E — поворот на 90°, R — сброс.
- **V** (или кнопка «Тактика») — вид от третьего лица и от первого. Клик по клетке по-прежнему ходит и колдует.
- Кнопки заклинаний справа (или цифры 1–9).
- **Esc** — отменить заклинание, **Пробел** — отдых (восстановление, ход).
- **Отдых / Зелье** — расходуют действие и восстанавливают ресурсы.
- Окно **Мастер** внизу — общение с LLM/нарратором.

## Звук

- **Звуковые эффекты заклинаний** синтезируются в браузере через Web Audio API (огонь, молния, вода, лёд, земля, яд, нефть, магия, взрыв, попадание, уровень, смерть) — без файлов-ассетов.
- **Озвучка мастера** — голосовые фразы в `audio/master/`, проигрываются, когда мастер говорит (введение, раунды, комбинации, взрыв, победа/поражение). Переключаем громкость — кнопка 🔊/🔇 в шапке.

## Стек

- **Core**: C# (`netstandard2.1`), xUnit тесты в `csharp/DivOS.Core.Tests`
- **Web**: Blazor WASM (`net10.0`), `csharp/DivOS.Web`
- **Frontend (JS)**: Plain HTML + CSS + vanilla JS (ES-модули), Three.js в `js/vendor/three.module.js` (MIT) — рендер/UI без игровых правил
- **Тесты**: `node test/run-all.mjs` (JS-контракты рендера/UI + `dotnet test`)

## Тесты

```bash
# C# тесты (Core + Web)
dotnet test

# JS-тесты + dotnet test одной командой (49 сьютов, headless через test/bridge_harness.mjs)
node test/run-all.mjs
```

Оба набора **обязательны** и должны проходить без регрессий перед коммитом/мержем.

## Структура (актуальное ядро)

```
csharp/
  DivOS.Core/              # Чистая игровая логика (netstandard2.1)
    World.cs               # Карта, актёры, занятость, CanClimb (partial: Fields/Props/Geometry/Navigation)
    Combat.cs              # Клик, атака, движение, АП (partial: Cast, Ai)
    PeacefulMode.cs        # Мирный полигон: ходьба/лазание/прыжок без АП (вынесено из Combat)
    Actor.cs               # Актёры, PosFx/PosFy, инвентарь, статы
    Navigation.cs          # MicroZone, NavDisc, MicroGrid, CanLand (partial: Disc/Zone/Dijkstra/Ai/Build)
    Config.cs              # Тiles, комбо, существа, заклинания
    Physics.cs             # Комбо, урон, статусы
    GameLoop.cs            # Раунд, EndPlayerTurnAsync, DM hook
  DivOS.Core.Tests/        # xUnit тесты (net10.0)
  DivOS.Web/               # Blazor WASM (net10.0)
    wwwroot/
      js/bridge.js         # Координатор моста Core → view3d.js/ui.js (подсистемы — js/bridge*.js)
      js/view3d.js         # Three.js рендер
      js/ui.js             # UI, подсветка хода, панели
      assets/...           # Модели GLTF, текстуры
      audio/...            # Озвучка мастера

js/                        # Клиент (Blazor тянет отсюда): 57 своих модулей + 5 vendor
  ui.js, view3d.js (ядро BoardView), view3d*.js (15 функций-модулей, общие хелперы view3dShared.js)
  bridge*.js (7 подсистем моста: shadow, zones, fx, admin, hotkeys, settings, template)
  zoneOutline.js, zoneShapes.js, zoneFill.js, zoneMarching.js, castZone.js  # геометрия зон
  boardGeom.js, scale.js, propFootprint.js, terrainSmooth.js                 # чистая геометрия
  config.js, tuning.js     # СГЕНЕРИРОВАНЫ tools/gen-config.mjs / gen-tuning.mjs
  bridge.js — в csharp/DivOS.Web/wwwroot/js/ (рукописный)
  vendor/three.module.js, cannon-es.js, GLTFLoader.js, …

docs/
  ideas.md                 # Бэклог идей с приоритетами
  next-iteration.md        # План текущей итерации
  game-logic.md            # Правила боя (источник — C# Core)
  milestones.md            # Хронология вех
  known-bugs.md            # Известные баги и статус
  genre-contract.md        # Жанровая ставка (пошаговка + вертикальность)
  engine-decision.md       # Выбор движка (Godot 4 для нативного клиента)
  engine-survey.md         # Обзор движков
  nav-refactor-plan.md     # План рефактора навигации
  task-meters-primary.md   # Задача meters-primary
  development.md           # Завершённые фичи и техдолг
  agent-styles.md          # Протокол работы агентов

test/
  *.test.mjs               # 50 сьютов: поведенческие (живой bridge.js/BoardView через bridge_harness.mjs) + геометрия
  bridge_harness.mjs       # Headless DOM/Canvas/window/localStorage + dotnet-мок (без jsdom)
  strip-query*.mjs         # Node-хуки: снимают ?v= и резолвят wwwroot/js → js/
  run-all.mjs              # Запуск всех тестов (49 сьютов + dotnet test)

index.html, css/style.css  # Точка входа JS-версии
audio/master/              # Озвучка мастера
assets/                    # Модели GLTF (тоже линкуются в wwwroot)
```

## Документация

- [Архитектура и руководство для агентов](docs/architecture.md) — карта кодовой базы, классы, циклы, потоки данных и фоллбэки
- [Идеи и бэклог](docs/ideas.md) — приоритеты, статусы, оставшиеся фичи
- [Следующая итерация](docs/next-iteration.md) — что делаем сейчас
- [Правила боя](docs/game-logic.md) — актуальные правила (C# Core)
- [Вехи](docs/milestones.md) — хронология ключевых решений
- [Известные баги](docs/known-bugs.md) — открытые и закрытые
- [Жанровый контракт](docs/genre-contract.md) — пошаговка + вертикальность vs RTwP
- [Решение по движку](docs/engine-decision.md) — Godot 4 для нативного клиента
- [Обзор движков](docs/engine-survey.md) — сравнение вариантов

## Чего пока нет (и что потребовало бы для AAA)

Это прототип ядра. Полноценный AAA (ангельский код, мультиплеер,
проскальзывание, система стрельбы, полностью physically-based рендер)
— это годы работы большой команды. Здесь реализована игровая механика,
ради которой затевался проект: тактический бой, богатая элементальная
физика и живой мастер.