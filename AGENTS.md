# Правила для агентов

## Номер сборки и слияние в main

- **Публичный номер сборки** — `m<N>`, где `N` — номер pull request, смерженного в `main`
  (тот же номер, что в GitHub: «Merge pull request #N» или `(#N)` в squash).
- В **исходниках репозитория** везде плейсхолдер **`dev`** (`RAGDOLL_BUILD`, `?v=dev` в import,
  `meta divos-build`, `WebBuild` при локальном `dotnet run`).
- **Не менять вручную** `m109` / номера в JS ради «новой сборки»: при деплое workflow
  `deploy-pages.yml` подставляет `m<N>` из сообщения коммита в `main`, в `InformationalVersion`,
  `build.json`, cache-bust и `RAGDOLL_BUILD` в артефакте Pages.
- На **стартовом экране** Blazor показывается `сборка m<N>` (из `WebBuild.Label`).

## Сборки C#

- `csharp/DivOS.Core` — `netstandard2.1`, `LangVersion` 9.0. Это потолок Unity. Язык и целевой фреймворк ядра не повышать.
- У ядра нет зависимостей от Blazor, ASP.NET, браузера и `UnityEngine`. Игровая логика остаётся переносимой.
- `csharp/DivOS.Web` и `csharp/DivOS.Core.Tests` — `net10.0`.
- SDK в `global.json` — 10.0.x, `rollForward: latestFeature`.
