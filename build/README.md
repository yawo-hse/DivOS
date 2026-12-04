# Идентификатор публикации

В git — всегда плейсхолдер **`dev`**.

После слияния в `main` workflow **Deploy to GitHub Pages** выставляет **`m{N}`**,
где `N` — номер PR. Это же значение:

- на стартовом экране (`WebBuild.Label`);
- в штампе ragdoll на поле (`RAGDOLL_BUILD`);
- в `csharp/build.json` (`id`, `pr`) для проверки обновления вкладки.

Подробнее — раздел «Номер сборки и слияние в main» в `AGENTS.md`.