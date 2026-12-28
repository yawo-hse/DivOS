# Правила для агентов

## Ветки и куда мержить

| Ветка | Назначение | GitHub Pages |
|--------|------------|----------------|
| **`main`** | Стабильная демо-линия; сюда только то, что готово показать на публичном URL | **Прод:** https://yawo-hse.github.io/DivOS/csharp/ (сборка `m<N>` после merge PR в `main`) |
| **`dev`** | Интеграция: фичи, багфиксы, доки в работе | **Два превью** (обновляются при пуше в `dev`): |
| | | **Fast** (без тестов в деплое): https://yawo-hse.github.io/DivOS/preview/fast/csharp/ |
| | | **Green** (тесты перед выкладкой): https://yawo-hse.github.io/DivOS/preview/green/csharp/ |

- **База для PR с кодом и играбельными изменениями:** `dev` (не `main`).
- **В `main`:** merge из `dev` осознанными порциями (веха / стабильная демо), hotfix — редко напрямую в `main` с последующим cherry-pick в `dev` при необходимости.
- **Doc-only** без срочности: можно в `dev`; крупные пачки идей — тоже `dev`, чтобы не крутить прод-сборку без нужды.
- **Имена веток агента:** `cursor/<описание>-8bf4`, базироваться от актуального `dev` (или от `main` только если `dev` ещё не подтянут — тогда сразу после merge влить `main` → `dev`).

Workflows живут в **`main`**: превью срабатывают на пуш в `dev` после того, как инфраструктура смержена в `main`. Ветка **`pages-site`** — служебная копия дерева сайта (прод + `preview/*`), агентам вручную не коммитить.

## Номер сборки и слияние в main

- **Публичный номер прод-сборки** — `m<N>`, где `N` — номер pull request, смерженного в `main`
  (тот же номер, что в GitHub: «Merge pull request #N» или `(#N)` в squash).
- **Превью dev** — метки `dev-fast-<run>` / `dev-green-<run>` (не `m<N>`).
- В **исходниках репозитория** для локальной сборки — `RAGDOLL_BUILD = 'dev'`, `WebBuild` = `dev`
  при локальном `dotnet run`, `css/app.css?v=dev` в `index.html`; в импортах JS сейчас единый
  `?v=m193` (одинаковый для всего семейства — его требует `test/view3d_split.test.mjs`).
  При деплое `tools/ci/pages-assemble.sh` заменяет все `?v=<...>` на метку сборки (`m<N>`/`dev-*`),
  поэтому руками номера в JS не менять.
- **Не менять вручную** `m109`/`m193`/номера в JS ради «новой сборки»: при деплое workflow
  `deploy-pages.yml` подставляет `m<N>` из сообщения коммита в `main`, в `InformationalVersion`,
  `build.json`, cache-bust (`?v=` во всех JS) и `RAGDOLL_BUILD` в артефакте Pages.
- На **стартовом экране** Blazor показывается `сборка m<N>` (из `WebBuild.Label`) на проде; на превью — соответствующая метка fast/green.

## Сборки C#

- **Вне песочницы Cursor.** `dotnet build` / `test` / `run` / `restore` / `publish` и `node test/run-all.mjs` — только с `required_permissions: ["all"]`. В sandbox MSBuild зависает на IPC; не ждать и не ретраить там же.
- `csharp/DivOS.Core` — `netstandard2.1`, `LangVersion` 9.0. Это потолок Unity. Язык и целевой фреймворк ядра не повышать.
- У ядра нет зависимостей от Blazor, ASP.NET, браузера и `UnityEngine`. Игровая логика остаётся переносимой.
- `csharp/DivOS.Web` и `csharp/DivOS.Core.Tests` — `net10.0`.
- SDK в `global.json` — 10.0.x, `rollForward: latestFeature`.

## Cloud Agent (локальные тесты в VM)

- Конфиг образа: **`.cursor/environment.json`** → `scripts/cloud-agent-install.sh` (**.NET SDK 10**, `dotnet restore` + `build`; Node уже в базовом образе).
- После merge в `dev`/`main`: в Dashboard → Environment → **Trigger build**, дождаться зелёного build; новые агенты поднимутся с `dotnet` в PATH.
- Проверка у агента: `node test/run-all.mjs` (как CI). NuGet: нужен egress на `api.nuget.org` (или allow-all).

## CI и деплой (кратко)

- `ci.yml` / `ci-csharp.yml` — пуш и PR в **`main`** и **`dev`**.
- `deploy-pages.yml` — только **`main`**, тесты обязательны.
- `preview-dev-fast.yml` / `preview-dev-green.yml` — пуш **`dev`**: сборка WASM, `pages-site`, **сразу deploy** на Pages (green — с тестами до сборки). Ветки `dev` и `main` разрешены в окружении `github-pages`.
- `pages-publish.yml` — только **`workflow_dispatch`**: ручная выкладка всего `pages-site`.
- Общая сборка WASM/static: `tools/ci/pages-assemble.sh`; подмешивание превью на проде: `tools/ci/merge-preview-trees.sh`.
- **JS-тесты опциональны при ручном запуске workflow**: все три workflow (`ci.yml`, `deploy-pages.yml`, `preview-dev-green.yml`) принимают вход `run_js_tests` (boolean, по умолчанию `true`). Если агент уже локально прогнал `node test/run-all.mjs` перед пушем в `dev`, при ручном запуске cloud-репа можно выставить `run_js_tests = false`, чтобы не прогонять их второй раз. При обычном пуше в `main`/`dev` тесты остаются обязательными.
## Квады пропов и геометрия (важные факты)

Копить здесь найденные грабли, чтобы не переоткрывать их заново.

- **Мир**: 1 клетка = 1 м, `+X` восток, `+Y` вверх, `+Z` юг. `cellPos(x, y, lift)` переводит полевые координаты в мировые.
- **Ящик (CRATE)** — размеры карточки, физики и меша НЕ совпадают:
  - карточка `StaticHalfX/Y/Z = 0.43 / 0.40 / 0.43`;
  - тело физики — изотропный `Box` с `half = 0.40`;
  - меш `_makeCrateGeometry(0.86, topM, 0.86, bevel = 0.06)`: плоская крышка/дно ±0.43 по X/Z, верх меша `0.05 + 0.78 = 0.83` (`platformM`), а **боковые стенки** расходятся скосом до ±0.49 по X/Z (плоская часть стенки ≈0.72 по высоте).
- **Бочка (BARREL)**: карточка `0.36 / 0.525 / 0.36`, тело — сфера `half = 0.38`, меш — цилиндр `r ≈ 0.34–0.38`, `h = 1.05`.
- Поэтому в квадах **нельзя брать `e.half` для всех осей**: боковая грань ящика на `0.49`, иначе квад утопает в стенке. Верхняя грань — ±0.43 в плоскости, `e.half` по нормали.
- **`_propTopCorners(e)`** выбирает грань `BOX_FACES` с максимальным dot нормали к world up и возвращает:
  - `corners` — полевые `[fx, fz]` (для регистрации и ленты);
  - `corners3D` — мировые `{x, y, z}` каждой вершины (для наклона квада);
  - `roof` — максимальный Y выбранной грани;
  - `topDot` — dot нормали с up (порог «верхняя грань» 0.9 ≈ 26°).
  Для ящика полуразмеры анизотропные: верх — `0.43 / e.half / 0.43`; бок — нормаль на `0.49 + 0.012` наружу (эпсилон обязателен: `fillLift` поднимает по Y, а не по нормали вертикальной стенки), в плоскости `0.40 × 0.43`.
- **`_syncPropQuads()`**:
  - `useTop` (`topDot ≥ 0.9`): вершины ставятся по `corners3D[cornerMap[i]] + fillLift`, каждая со своей высотой — квад наклоняется вместе с гранью;
  - `!useTop`: кватернионом вращается ТОЛЬКО горизонтальный вектор `(w.x − b.x, 0, w.z − b.z)`, высота = `roof + lift`. Вращать вертикальную компоненту (~0.43 м) нельзя — на склоне квад наклоняется зеркально;
  - `cornerMap` считается ОДИН раз при регистрации (`qFieldCornerMap`); искать ближайший угол каждый кадр нельзя — углы схлопываются при повороте;
  - тест Т4 в `test/prop_quads.test.mjs` (yaw 90° в fallback-ветке) обязателен — не убирать поворот в `worldOf`.
- **Регистрация**: `_rebuildPlatformHighlights` → `_propCoverAt` (`restingEntries` обязан отдавать `{ oid, body, half, kind, spec }`) → `_propTopCorners` → `_addBoardZoneHighlight` → `_propQuads.set(oid, …)` → `_syncPropQuads()`.
- **Отладка/контракты**: `setPropQuadDebug`/`_propQuadReportText` (админка, «Отладка квадов»); `js/view3dZones.js` не импортирует `config.js` (`test/import_lint.test.mjs`).

## Отладка фич в админке (правило для всех агентов)

**Любая сложная новая фича** (визуальный конвейер, расчёт геометрии, режимы
рендера, что угодно с нетривиальным рантаймом) **добавляется вместе с окном
отладки в админке** — чекбокс `#tune<Feature>Debug` в секции «Вид»:

- view: метод `set<Feature>Debug(on)` + живой отчёт `_featureReportText()`
  в фиксированном div (обновление раз в ~20 кадров через `tickReport` в
  `BoardView.sync()` / `_syncDebugReports()`; **не в `renderFrame`** — живой
  цикл `ui.render()` его не вызывает) — по образцу «Отладки теней»
  (`setShadowDebug` / `_shadowReportText`);
- bridge.js: чекбокс в god-панели + проводка `ui.view?.set<Feature>Debug`.

Зачем: живой отчёт рантайма позволяет находить проблемы без пересборки и
гаданий — так были найдены причины пустых теней (вырожденный фрустум).

## Тесты: поведение, а не регулярки по исходникам

- Для проверки **рантайм-поведения** JS-модулей/моста/рендера **не пишите**
  source-contract-тесты (`readFileSync` + RegExp по `.cs`/`.js`). Поднимайте
  живой код headless: `test/bridge_harness.mjs` (`bootBridge({ id, meta })`,
  `cellDto(x, y, o)`, `heroDto(o)`, `dotnet`-мок, DOM/Canvas/localStorage) —
  и проверяйте состояние/DOM/вызовы. Для `BoardView` — живой
  `BoardView.prototype` (как в `test/hp_bars.test.mjs`, `test/prop_quads.test.mjs`).
- `readFileSync` в тестах допустим только для фикстур (`test/fixtures/golden-*.json`),
  структурных/импортных проверок (`import_lint`, `view3d_split`, `config_generated`)
  и явных xUnit-контрактов C#, недостижимых из JS.
- Харнесс: `test/bridge_harness.mjs` + `test/strip-query.mjs`
  (`?v=` срезается) + `test/strip-query-hook.mjs` (импорты из
  `csharp/DivOS.Web/wwwroot/js/` резолвятся в корневые `js/`). Зависимостей
  вроде `jsdom` не добавляем.

## Классы и наследование (решение юзера 2026-12-27)

- В C# и JS/TS **классы и наследование разрешены**: если для обобщения логики (или для любой другой цели) агенту нужно их использовать — использовать смело. Это не запрещено; «композиция» — предпочтительный паттерн по умолчанию, а не табу.
- **`view3d*` модули — функции-модули** (пункт 3, вариант A): `export function fn(view, ...)`, тонкие делегаты с прежними именами — методы `BoardView` в `js/view3d.js`. Все 15 модулей переведены (этап 3 завершён 2026-12-28), legacy-`*Methods` и `Object.assign(BoardView.prototype, …)` больше нет. Новые подсистемы `view3d` пишутся так же: экспорт `fn(view, ...)`, общие хелперы — в `js/view3dShared.js`.

## Реестр настроек (визуал и физика) и дисциплина кода

### Реестр настроек: `csharp/DivOS.Core/Tuning.cs` → `js/tuning.js`

Единственный источник параметров, которые юзер крутит в админке: только
**визуал и физика** (геймплейные константы — АП, урон — сюда не входят).

- Меняем `Tuning.cs` → фикстура `test/fixtures/golden-tuning.json`
  (`DIVOS_WRITE_GOLDEN=1 dotnet test --filter TuningGoldenTests`, затем проверить
  `TuningGoldenTests` без переменной) → `node tools/gen-tuning.mjs`.
- `js/tuning.js` — СГЕНЕРИРОВАННЫЙ файл, руками не правят; `test/tuning.test.mjs`
  проверяет актуальность (`--check`). Код читает `tuneValue('группа.ключ')`.
- В `boardGeom.js` `OVERLAY_LIFT` — геттеры к реестру (живые в рантайме);
  в `propBodies.js` константы физики — функции-геттеры от `tuneValue`.
- Админка → «Тюнинг (визуал и физика)»: панель строится из реестра
  (`initTuningPanel` в `bridge.js`), переопределения — в `localStorage`
  (`divos_tuning`), не трогают снапшоты/Core.
- **Процесс фиксации:** юзер жмёт «Скопировать для агента» → в буфере markdown
  вида `- visual.overlay.fill: 0.03 -> 0.05 (OVERLAY_LIFT, visual)` + `build` +
  `comment`. Агент меняет `Default` в `Tuning.cs` → обновляет фикстуру →
  `node tools/gen-tuning.mjs` → если `TouchesGolden`, осознанно обновляет
  golden → тесты → коммит.

### Дисциплина кода: `node tools/ci/check-discipline.mjs`

Трещотки (пороги — `tools/ci/budget.json`, превышение = красный CI; обновление
порога — осознанная правка с комментарием в PR, как golden):

1. бюджет строк по областям (`lines`);
2. доля дублей `jscpd` (`duplicationPct`, мин. 12 строк / 80 токенов);
3. типизация: файлы с `// @ts-check` не уменьшаются, `tsc --noEmit` по ним,
   новые `js/*.js` обязаны быть сразу с `// @ts-check` (`strictFiles`/`legacyUntyped`);
4. мёртвый код `knip` (`knipBaseline` в `js/`).

Dev-зависимости в корневом `package.json` (`jscpd`, `knip`, `typescript`) —
только для CI/агентов (`npm ci`); в игру и артефакт Pages не попадают.
Обновить пороги после осознанного изменения: `node tools/ci/check-discipline.mjs --write`.
