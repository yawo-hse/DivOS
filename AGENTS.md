# Правила для агентов

## Сборки C#

- `csharp/DivOS.Core` — `netstandard2.1`, `LangVersion` 9.0. Это потолок Unity. Язык и целевой фреймворк ядра не повышать.
- У ядра нет зависимостей от Blazor, ASP.NET, браузера и `UnityEngine`. Игровая логика остаётся переносимой.
- `csharp/DivOS.Web` и `csharp/DivOS.Core.Tests` — `net10.0`.
- SDK в `global.json` — 10.0.x, `rollForward: latestFeature`.
