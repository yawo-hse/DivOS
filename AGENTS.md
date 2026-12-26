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
- В **исходниках репозитория** везде плейсхолдер **`dev`** (`RAGDOLL_BUILD`, `?v=dev` в import,
  `meta divos-build`, `WebBuild` при локальном `dotnet run`).
- **Не менять вручную** `m109` / номера в JS ради «новой сборки»: при деплое workflow
  `deploy-pages.yml` подставляет `m<N>` из сообщения коммита в `main`, в `InformationalVersion`,
  `build.json`, cache-bust и `RAGDOLL_BUILD` в артефакте Pages.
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
## Отладка фич в админке (правило для всех агентов)

**Любая сложная новая фича** (визуальный конвейер, расчёт геометрии, режимы
рендера, что угодно с нетривиальным рантаймом) **добавляется вместе с окном
отладки в админке** — чекбокс `#tune<Feature>Debug` в секции «Вид»:

- view: метод `set<Feature>Debug(on)` + живой отчёт `_featureReportText()`
  в фиксированном div (обновление раз в ~20 кадров в `renderFrame`) — по
  образцу «Отладки теней» (`setShadowDebug` / `_shadowReportText`);
- bridge.js: чекбокс в god-панели + проводка `ui.view?.set<Feature>Debug`.

Зачем: живой отчёт рантайма позволяет находить проблемы без пересборки и
гаданий — так были найдены причины пустых теней (вырожденный фрустум).
