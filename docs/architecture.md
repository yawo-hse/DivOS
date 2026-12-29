# Архитектура DivOS — справочник для ИИ-агентов

> Назначение: быстро понять **кто за что отвечает, кто кого вызывает и где что ломается**,
> не читая все ~25,6 тыс. строк живого кода (плюс ~20 тыс. строк тестов и инструментов)
> подряд. Документ описывает актуальное состояние на 2026-12-28 (ветка `dev`,
> `DivOS.Core` — источник истины; этапы 3–5 саги «Сокращение» выполнены).
>
> Связанные документы: [game-logic.md](game-logic.md) (правила боя),
> [development.md](development.md) (удаление legacy JS-ядра и план рефактора),
> [entity-cards.md](entity-cards.md) (карточки сущностей), [free-world.md](free-world.md)
> (свободный мир и физика), [agent-styles.md](agent-styles.md) (протокол агента).

---

## 1. Карта репозитория

```
csharp/
  DivOS.Core/        # Чистая игровая логика (netstandard2.1, C# 9) — ИСТОЧНИК ИСТИНЫ
                     #   46 .cs, ~8 372 строки (исходники без bin/obj; с obj/ — ~8 424)
  DivOS.Web/         # Blazor WASM (net10.0): экраны, интероп C# ↔ JS (8 .cs + 4 .razor, ~2 099 строк)
    wwwroot/js/      # bridge.js — рукописный координатор (610 строк); подсистемы — js/bridge*.js; остальные js копируются с корня (MaterializeLinkedWwwroot)
  DivOS.Core.Tests/  # xUnit (net10.0), 55 .cs: 54 класса тестов (455 [Fact]/[Theory]) + TestHelpers.cs, ~9 173 строки
js/                  # 57 своих .js (~14 848 строк, включая 7 bridge*.js) + 5 vendor (62 файла всего):
                     #   * рендер/UI/геометрия/физика-клиента (живые)
                     #   * vendor/ — three.module.js, cannon-es.js, GLTFLoader, BufferGeometryUtils, SkeletonUtils
                     #   * legacy JS-ядро (world/combat/actors/physics/dm/editor/neuralNet)
                     #     УДАЛЕНО на этапе 1 рефакторинга
csharp/DivOS.Web/wwwroot/js/bridge.js  # Живой мост C# → UI/BoardView
test/                # 56 .mjs: 50 тестов (49 в test/run-all.mjs; prop_poses.test.mjs — ручной)
                     #   + 5 хелперов/хуков (run-all, strip-query*, bridge_harness, c2_stub_hook)
                     #   + test/props/gravity_smoke.mjs (ручной смоук) + fixtures
tools/               # 13 .mjs (~2 317 строк): build-скрипты/генераторы, CI-трещотки, диагностика, probes
docs/                # эта документация и тематические доки
assets/, audio/, css/
index.html           # редирект на ./csharp/
```

**Правило источника истины:** все механики — только в `csharp/DivOS.Core`.
Legacy JS-ядро (`js/world.js`, `js/actors.js`, `js/combat.js`, `js/physics.js`,
`js/dm.js`), старый редактор (`js/mapEditor.js`, `js/editorUI.js`) и нейросеть
(`js/neuralNet.js`) **удалены** на этапе 1 рефакторинга; ключевые parity-тесты
перенесены в xUnit (`MechanicsParityTests`). Модули-хелперы `js/boardGeom.js`,
`js/scale.js`, `js/castZone.js`, `js/cellDelta.js`, `js/props.js`,
`js/jumpReach.js`, `js/microgrid.js` — общие: их читает живой рендер; менять их
можно, но игровых правил в них не добавлять.
JS-рендер (`view3d*.js`, `ui.js`, `propBodies.js`, `ragdoll.js`, `debris.js`,
`bridge.js`) развивается, но **правил игры не содержит**.

---

## 2. Слои и направление зависимостей

```
┌────────────────────────────────────────────────────────────────────┐
│ DivOS.Web (Blazor WASM)                                            │
│   Game.razor  ── экраны Start / ClassSelect / Editor / Game        │
│   UiInterop / AudioInterop / MetaBuilder / StateDtos               │
│   CoreSnapshot (проверка работоспособности ядра)                   │
└───────────────▲──────────────────────────────┬─────────────────────┘
                │ C# → JS (JsInvokable)        │ JS → C# (bridge.js)
                │                              ▼
┌───────────────┴──────────┐      ┌───────────────────────────────────┐
│ DivOS.Core (чистый C#)   │      │ csharp/DivOS.Web/wwwroot/js/      │
│  GameLoop                │      │  bridge.js  (+ js/bridge*.js)    │
│   ├─ World               │      │  ui.js      (UI + rAF-цикл)      │
│   ├─ Combat              │      │  view3d.js  (Three.js BoardView) │
│   ├─ Actor               │      │  propBodies/ragdoll/debris       │
│   ├─ Physics             │      │  sound.js, zone*.js, heroModel.. │
│   ├─ DM / Director       │      │  cannon-es, three.js (vendor)    │
│   ├─ Navigation / Jump   │      └───────────────────────────────────┘
│   ├─ Config / Content    │                    │
│   └─ IUi / IAudio        │                    ▼
└──────────────────────────┘      ┌───────────────────────────────────┐
                                  │ DOM (#game-host), WebGL, WebAudio │
                                  └───────────────────────────────────┘
```

Зависимости **односторонние**: Core ничего не знает о Blazor/JS/DOM.
Обратные вызовы из Core → UI идут через интерфейсы `IUi`/`IAudio`
(`UiInterop`/`AudioInterop` в Web, `NoopUi`/`NoopAudio` в headless-тестах).

---

## 3. Классы, их роль и связи

### 3.1 C# Core

| Класс / статический класс | Файл | Роль и связи |
|---|---|---|
| **`GameLoop`** | `GameLoop.cs` | Оркестратор партии: `StartGame` / `StartGameCustom` / `StartEncounter`, `EndPlayerTurnAsync` (раунд врагов), `HandleClick`, `ToggleSpell/Jump/Push/Crouch`, `Rest`, `UsePotion`, `AskDM`, `CaptureSnapshot/GodRewind`, god-команды. Держит `World`, `Combat`, `DM`, `Hero`, `Ui`, `Audio`, `Options`. |
| **`World`** | `World.cs` + `World.Fields.cs` + `World.Props.cs` + `World.Geometry.cs` + `World.Navigation.cs` (partial) | Карта `W×H`, клетки `Cell` (плоский `_cells`), `ActorList` и индекс занятости, `CanWalk/CanStand/CanEnter/CanClimb`; поля/погода/ветер (`World.Fields.cs`), пропы, обломки, взрывы и столкновения (`World.Props.cs`), геометрия форм/лучей/высот (`World.Geometry.cs`), навигация, кеш зон и Дейкстра (`World.Navigation.cs`). Копит факты `Explosions`/`Cuts`/`Collisions`/`PropCommands` до дренажа в `BuildState`. |
| **`Combat`** | `Combat.cs` + `Combat.Cast.cs` + `Combat.Ai.cs` (partial) | Боевые действия: `HandleClick` → `ClickMoveOrAttack` / `ClickJump` / `ClickPush`, `SpendAp`, `AfterAction`, `ResolveDeaths` (`Combat.cs`); `CastSpell`/`PlanCast` (единый расчёт каста и превью), снаряды, геометрия и `ApplyShape` (`Combat.Cast.cs`); `AllyTurn`, `EnemyTurn`, `AiAct`, `AiConsiderStance`, `AiMoveToward` (`Combat.Ai.cs`). Держит `SelectedSpell`, `JumpMode`, `PushMode`, `Busy`, `Log`, `Turn`, `Over`, `Outcome`. |
| **`Actor`** | `Actor.cs` | Актёр: `PosFx/PosFy` (единственная правда позиции в метрах), `X/Y` и `Mx/My` производные, статы, инвентарь, станы, `MovePath`, `Anim` (в т.ч. `ragdoll` payload), `KnockbackResult`, `EndTurn`, `TickStatuses`. Фабрики — `ActorFactory.CreateHero/CreateCreature`. |
| **`Physics`** (static) | `Physics.cs` | Элементальная физика: `MakeField`, `ApplySpellToTile`, `ResolveCombo` (комбо + урон + поля + цепная молния), `ResolveSlam` (урон об препятствие + payload рэгдолла), `ApplyKnockback`, `ComputeDamage`, `ApplyStatus`, `TickStatuses`. |
| **`Physics` → `SpellCtx`** | `Physics.cs` | Контекст применения заклинания (`World`, `Combat`, `Origin`, `Power`, `Log`). |
| **`Config`** | `Config.cs` | Все данные игры: `TILES`, `SPELLS`, `ELEMENTS`, `COMBOS` (словарь комбо), `STATUSES`, `CLASSES`, `CREATURES`, `WEATHER`, `WIND_DIRS`, `LEARN_AT_LEVEL`, `SLAM`, `MAP_W/MAP_H`, `TileDef`, `PropBodyCard`, `MapDef`. |
| **`Content`** | `Content.cs` | Контент кампании: `EncounterDef`, `SpawnDef`, `RewardDef`, `ItemDef`, `PerkDef`, `CampaignDef`, `ThreatOf`. |
| **`DM`** | `DM.cs` | Мастер: `RunRound` (LLM → fallback на `ScriptedRound`), `RunDirectorRound`, `Parse` JSON, `ApplyActions`/`ApplyEvent`, `BuildMessages`, `StateSummary`, `ScriptReplies`. В WASM-сборке `CallLLM`/`Ping` заглушены → всегда скрипт. |
| **`Director` (`IDirector`)** | `Director.cs` | Контур режиссёра: `ScriptedDirector`, `LlmDirector`, `FallbackDirector` (при ошибке/молчании уходит в скрипт). Пока `GameLoop` ведёт раунды через `DM.RunRound`; переключение запланировано на сагу «Кампания». |
| **`Navigation`** | `Navigation.cs` + `Navigation.Disc.cs` + `Navigation.Zone.cs` + `Navigation.Dijkstra.cs` + `Navigation.Ai.cs` + `Navigation.Build.cs` (partial) | Навигация по микро-графу: `NavDisc` (`Micro333`/`Dense025`), диски/дырки и `MicroZone` (`FieldAllows`, `CanLand`, `PrunedDisks`), Дейкстра по метрам, выбор шага ИИ (`PickMoveToward`), сборка зоны хода (`BuildZone`). Геометрия контура — только клиент (`js/zoneOutline.js`); Core отдаёт диски и дырки в DTO. |
| **`JumpReach`** | `JumpReach.cs` | Бюджет импульса прыжка (`MaxImpulseM`, `ImpulseCost`), `CanJumpTo`, `Targets` (статический кеш с `_gate`), `SegmentClear`, `BuildArcPath`. |
| **`LandingRules`** | `LandingRules.cs` | Единый валидатор посадки (`Check`/`TryLand`/`Toast`) и `BodyFree` (занятость точкой/телом актёра). |
| **`PlatformZone`** | `PlatformZone.cs` | Цены достижения поверхностей/крыш (`Costs(world, actor, maxAp)`), для рельефных карт и карточек-платформ. |
| **`Visibility` / `Los`** | `Visibility.cs`, `Los.cs` | Лучи видимости, дым (`SmokeDensity`), `VisResult`, `RayBlock`. |
| **`Surface` / `PlatformSurface` / `Scale`** | `Surface.cs`, `PlatformSurface.cs`, `Scale.cs` | Сглаженная поверхность рельефа (`CornerHeight`, `HeightAt`), высоты крыш, константы масштаба (`CELL_M=1`, `FLOOR_TOP_M=0.05`, высоты актёров). |
| **`MicroGrid` / `TileIndex` / `Occupancy`** | ... | Производные микро-координаты, быстрый индекс клеток, ленивый индекс занятости (`OccupancyEpoch`). |
| **`CampaignRun` / `HeroProgress` / `DetRng`** | ... | Кампания, перенос прогресса героя между встречами, детерминированный ГПСЧ. |
| **`GameSnapshot` / `GameOptions` / `IUi` / `IAudio`** | ... | Снимки для отката, настройки, интерфейсы вывода/звука (`NoopUi`, `NoopAudio` для headless). |
| **`MapEditor` / `EditorMap` / `EditorMapValidator`** | `MapEditor.cs` | Редактор карт: `EditorMap`, `EditorSpawn`, `Validate`, `ToMapRows`. |
| **`AnimImpulse`** | `AnimImpulse.cs` | Чтение/сброс одноразовых импульсов `act`/`hurt`/`slam` из `Actor.Anim`. |

### 3.2 Blazor Web

| Класс / файл | Роль |
|---|---|
| **`Game.razor`** | Компонент-хост: 4 экрана (`Start`, `ClassSelect`, `Editor`, `Game`), настройки, редактор карт, `[JSInvokable]`-методы (`OnClick`, `PreviewCast`, `EndPlayerTurn`, `God*`, `Tune*`, `ReportPropImpacts`, `PropPoses`, `DebrisPoses`, `RelocateProp`, `RelocateSettle` и т.д.). Создаёт `GameLoop`, `UiInterop`, `AudioInterop`, вызывает `bridge.init`. |
| **`UiInterop`** | Реализация `IUi`: одноразовые события (`Toast`, `fx`, `float`, `shot`, `combo`) + `Refresh()` → `bridge.state(BuildState(game))`. Собирает `GameStateDto`: delta-клетки, актёров, лог, зону хода (диски/дырки/прыжки/лазание/цены), `castZone`, сетку высот, факты взрывов/разрезов/столкновений/команды пропов. |
| **`AudioInterop`** | Реализация `IAudio` → `bridge.sfx/spellSfx/voice/playMaster`. |
| **`MetaBuilder`** | Генератор `MetaDto` по белому списку полей `TileDef`/`Spell`/`Element`/`Combo`/`Status`. Дрейф ловится `MetaGoldenTests`. |
| **`StateDtos.cs`** | Все DTO моста (`GameStateDto`, `ActorDto`, `CellDto`, `MetaDto`, `CastPreviewDto`, `GameStateDto` и т.д.). |
| **`SettingsDto`** | Настройки (localStorage через bridge) → `GameOptions`. |
| **`CoreSnapshot`** | Тестовый прогон Core без браузера (проверка стартовой карты и комбо). |
| **`WebBuild`** | Идентификатор сборки (`dev` локально / `m<N>` на проде), идёт в cache-bust `bridge.js?v=…` и бейдж. |
| **`App.razor`** | `ErrorBoundary` с кнопкой восстановления панели. |

### 3.3 JS-клиент (Blazor-режим и тесты)

| Модуль | Ключевые сущности | Роль |
|---|---|---|
| **`bridge.js`** | `init`, `meta`, `state`, `fx`, `shot`, `toast`, `mirror`, `cb` | Мост C# → JS (координатор, 610 строк): применяет delta-клетки, обновляет `mirror`/тень, передаёт ввод в C# (`OnClick`, `OnSpell`, …), принимает факты физики обратно. Подсистемы вынесены в `js/bridge*.js` (все под `// @ts-check`). |
| **`js/bridge*.js`** (7 модулей) | `bridgeShadow`, `bridgeZones`, `bridgeFx`, `bridgeAdmin`, `bridgeHotkeys`, `bridgeSettings`, `bridgeTemplate` | Подсистемы моста: `ShadowWorld`/`ShadowActor` (тень мира/актёров без правил); DTO зон хода → геометрия (`zoneOutline`/`zoneShapes`); `fx/combo/float/shot` + звук; god-панель/слайдеры/чекбоксы «Вид»; хоткеи/Escape/цифры; localStorage-настройки, тюнинг, модалки, fullscreen; разметка `#game-host`. |
| **`ui.js`** | `UI` | Ввод с канваса, камера (`panBy/zoomBy/orbitBy/rotate`), hover-пикинг (`screenToGrid`), подсветка/цель, панели (`renderHero/renderSpells/renderLog/renderWeather`), **единственный rAF-цикл** (`start` → `update(1/60)` + `render()`), `dispose()`. |
| **`view3d.js`** | `BoardView` (ядро, 950 строк) | Three.js-сцена: `setWorld`, `sync(state)` (главный кадр), `renderFrame`, менеджмент ресурсов (`dispose`), инстансированные подсветки, баджи/отладка, `_syncDebugReports()`. Тонкие делегаты на `BoardView.prototype` ставятся из `DELEGATE_MODULES`. |
| **`view3d*.js`** (15 модулей) | функции-модули `fn(view, ...)` (все переведены; `Object.assign` нет) | `view3dCamera`, `view3dHover`, `view3dTerrain`, `view3dProps`, `view3dRelocate`, `view3dFields`, `view3dZones`, `view3dCastZone`, `view3dShadows`, `view3dActors`, `view3dActorModels`, `view3dFx`, `view3dTextures`, `view3dDebugReports`, `view3dZoneDiagnostics`. Реализация — в модулях, публичные методы `BoardView` — тонкие делегаты в `view3d.js`. **Нельзя дублировать имена**, лимит 900 строк на модуль и 1000 на `view3d.js` (`test/view3d_split.test.mjs`). |
| **`view3dShared.js`** | `TILE`, `tileHeight`, `actorFootY`, `hexColor`, `r3`, `createOverlayMesh`, `tickReport`, `setDebugReport`, `createReportEl`, `makeCanvasTexture`, `boardOffset`, `disposeMaterial`, `disposeObject`, `storeGet/Set` | Общие хелперы семейства `view3d*` (без собственных делегатов на `BoardView`). |
| **`propBodies.js`** | `PropBodySystem` | Постоянные тела Cannon-es для пропов/статики/прокси актёров; heightfield рельефа; зоны гравитации; полёт пропа с ручной детекцией попаданий; осадка → `RelocateSettle`. |
| **`ragdoll.js`** | `Ragdoll` | Гибридная hit-reaction физика: костный риг героя/врага или `tumble`-фоллбэк, `syncActor`, `startSlam`, возврат в `restPos`. |
| **`poseGuard.js`** | `capturePoseHome`, `enforceActorPose`, `POSE_RULES` | Стража позы: правила `finite/upright/above-floor/body-above-feet`; вызывается из `view3dActors.js`, сохраняет yaw и клетку. |
| **`debris.js`** | `DebrisSystem` | Щепки взрыва/разреза: SAP-мир, статика по сигнатуре мира, сон/кап 120, `spawnBurst`, `drainDebrisPoses`. |
| **`physics3d.js`** | `Engine`, `createFreeWorld`, `FIXED_DT` | Общий адаптер Cannon-es (`createWorld`, `ground`, `staticHeightfield`, `staticBox`, `dynamicBody`, `step`, constraints, SAP-мир `createFreeWorld`). Используется `ragdoll.js` и `debris.js`; `propBodies.js` создаёт свой `CANNON.World` напрямую через `vendor/cannon-es.js`. При миграции на Rapier менять оба. |
| **`sound.js`** | `SoundEngine` | Web Audio синтез SFX и проигрывание озвучки мастера; unlock по жесту. |
| **`zoneOutline.js` / `zoneShapes.js` / `zoneFill.js`** | `zoneAllows`, `buildZoneOutline`, `holeField`, `groupLoopsForFill` | Точное JS-зеркало правила `MicroZone.FieldAllows`, построение контура/заливки по дискам и дыркам. |
| **`castZone.js`** | `castZoneLoops`, `spellGeoLoops`, `relocateFloorLoops` | Геометрия круга дальности, шара/полосы/луча для превью и «Перестановки». |
| **`terrainSmooth.js`** | `cornerHeights`, `getSmoothGrid`, `renderedSurfaceY` | Единая сглаженная поверхность (C#-зеркало `Surface.cs`), используется рендером, стопами, физикой, ховером. |
| **`heroModel.js` / `enemyModels.js` / `enemyAccessories.js`** | `HERO_MODELS`, `loadHeroGltf`, `ENEMY_SPECS`, `decorate*` | Загрузка/клонирование glTF героя и врагов, алиасы анимаций, процедурные аксессуары. |
| **`hoverShell.js` / `hoverPick.js` / `hoverPlacement.js`** | `HoverShell`, `faceCells`, `jumpHoverFromDirectPick` | Ховер-маркер и разбор граней/клеток. |
| **`rayBvh.js`** | BVH-ускоритель лучей | Быстрый pick по сцене для ховера. |
| **`liquidMesh.js` / `view3dFields.js`** | `liquidComponents`, `liquidField` | Жидкости (вода/нефть) как отдельные меши и поля. |
| **`labelLayout.js`** | `layoutLabel` | Раскладка текстовой подписи (холст по ширине текста, перенос длинных строк) без обрезки; используется `view3dHover.js`, тест `test/label_layout.test.mjs`. |
| **`zoneMarching.js`** | `gridLoops`, `chainSegments` | Общий marching squares для геометрии зон (без THREE/DOM); используется `zoneOutline.js`, `castZone.js`, `zoneShapes.js`. |
| **`propFootprint.js`** | `footHoleSpec`, `platformSpecForTile`, `tileId` | Силуэты пропов у основания и на «крыше» по карточке тайла (совпадают с мешами `0.86 м` / `r 0.34–0.38`); используется `zoneShapes.js`. |
| **`tuning.js`** | `TUNING`, `TUNING_BY_KEY`, `TUNING_VALUES`, `tuneValue`, `applyTuning`, `tuningOverrides`, `tuningClipboardText` | **Сгенерирован** `tools/gen-tuning.mjs` из `Tuning.cs` → `golden-tuning.json`; 78 параметров визуала и физики (только чтение в рантайме, запись через `applyTuning`). Руками не правят. |
| **`config.js`** | `TILES`, `SPELLS`, `COMBOS`, `ELEMENTS`, `STATUSES`, ... | **Сгенерирован** `tools/gen-config.mjs` из `test/fixtures/golden-meta.json` + UI-таблиц (`WEATHER`, `CLASSES`, `CREATURES`, `STARTER_MAP`, `SLAM`); руками не правят. Fallback-копия для headless-тестов, parity-тест и `--check` сверяют актуальность. |
| **`boardGeom.js`, `scale.js`, `castZone.js`, `cellDelta.js`, `props.js`, `jumpReach.js`, `microgrid.js`** | чистая геометрия/конвертации | Общие модули живого рендера; игровых правил не содержат. Legacy JS-ядро (`world.js`/`combat.js`/`actors.js`/`physics.js`/`dm.js`) удалено; `bridge.js` работает через `ShadowWorld`. |

### 3.4 Иерархия и композиция (важно для навигации)

- **C#**: строгая композиция, без наследования игровых классов. Интерфейсы: `IUi`, `IAudio`, `IDirector`. Все остальные — классы/статические сервисы. Частичные/вложенные типы: `World.PropPose`, `World.DebrisPose`, `World.CutFact`, `Navigation.NavDisc`, `Navigation.MicroZone`, `Config.MapDef`.
- **Классы и наследование**: в C# и JS/TS **разрешены** и используются смело, когда это обобщает логику или оправдано целями (решение юзера 2026-12-27). Композиция — предпочтительный паттерн по умолчанию, но не запрет.
- **JS `BoardView`**: **один класс** (`view3d.js`) + подсистемы в `view3d*.js`. Все 15 модулей — **функции-модули** `fn(view, ...)` (пункт 3, вариант A); делегаты на `BoardView.prototype` устанавливаются по экспортам модулей (`DELEGATE_MODULES` в `view3d.js`). `Object.assign` и legacy-миксинов `*Methods` больше нет; новые модули пишутся так же. Имя метода **не** должно существовать в двух местах (тест). Общие хелперы — в `view3dShared.js`.
- **JS UI**: `UI` владеет одним `BoardView`; `view` не знает о C# и DOM-панелях (кроме отладки/DOM-элементов).
- **`ShadowWorld` / `ShadowActor`** — лёгкие DTO-модели, реализующие ровно тот интерфейс, который нуждается в `UI`/`BoardView` (`get`, `isSolid`, `canWalk`, `allActors`, `renderPos`).

---

## 4. Потоки данных: C# ↔ JS

### 4.1 Как устроен мост

1. `Game.razor.StartAsync` создаёт `GameLoop(new UiInterop(bridge), new AudioInterop(bridge))`, вызывает `bridge.init("game-host", dotnetRef)` и `bridge.meta(BuildMeta(cls))`, затем `StartGame(...)`.
2. Любой `GameLoop.SyncUi()` вызывает `Ui.RenderHero/RenderSpells/RenderLog/HighlightMove/Refresh`. В `UiInterop` это пустышки, кроме `Refresh()` → `Fire("state", BuildState(game))`.
3. `bridge.state(s)` применяет снапшот, пишет `mirror`, перестраивает DOM/панели и вызывает `ui.refresh()` / `ui.view._syncMoveHighlight(...)`.
4. Ввод пользователя: `ui.js` (клик/клавиши) → `cb.onClick(...)` → `dotnet.invokeMethodAsync('OnClick', ...)` → `Game.razor.OnClick` → `GameLoop.HandleClick` → `Combat.*` → `SyncUi()`.
5. Одноразовые события из Core (`Toast`, `fx`, `float`, `combo`, `shot`, `voice`) идут **сразу** через `Fire(...)` и не ждут снапшота.
6. Обратная связь от физики: `view3d` (`onPropFacts/onPropPoses/onDebrisPoses/onPropSettle`) → `bridge` накапливает `ReportPropImpacts` / `PropPoses` / `DebrisPoses` и шлёт их пачками раз в 250 мс; `RelocateSettle` уходит сразу на каждую осадку → `Game.razor` → `GameLoop`/`World`.

### 4.2 Тени мира (Who is who в JS)

- `ShadowWorld` (`js/bridgeShadow.js`): `w`, `h`, `tiles[y][x]` (лёгкие клетки `{x,y,id,tile,hp,destroyed,oid,elevM,cut,fields}`), `actors` (`ShadowActor[]`), `weather/nextWeather/wind`, `_coreHeightGrid` (сетка высот C#), `meta`, `explosions`/`cuts`, `_collisionFacts`.
- `ShadowActor`: поля DTO актёра + `renderPos()` (интерполяция по `_movePath`), `standPoint`, `anim`, `crouched`, `spells`, `heightM`.
- `mirror`: `spells`, `elements`, `tiles`, `className`, `log`, `canMove`, `selectedSpell`, `jumpMode`, `pushMode`, `stateSeq`, `turn`, `controlledId`, `peaceful`.
- **Delta-клетки** (`cellDelta.js` + `UiInterop._sentCells`): первый пуш и смена мира/размера/`RequestFullState` — полный массив (`cellsFull=true`); далее только изменившиеся клетки. Несинхронизированный клиент просит полный снимок (`RequestFullState`).
- **`window.__divos`** — отладочный хэндл: `ui`, `mirror`, `shadows`, `world`, `zoneDebug`, `coreBuild`. `__divosZoneDebug.copyZoneSnapshot()` копирует диагностический снапшот зоны.

### 4.3 Кадр снапшота (`GameStateDto`, `UiInterop.BuildState`)

| Поле | Источник | Назначение в JS |
|---|---|---|
| `W,H,Turn,CanMove,Peaceful,Over,Outcome,ZoneOnObject,Terrain` | Core | Размер, ход, доступность действий, флаги зоны/рельефа |
| `Weather,NextWeather,Wind` | `World` | Бейдж и фон неба |
| `HeroClass,HeroId,ControlledId` | `GameLoop` | Чей «геройский» UI (override для god-контроля) |
| `SelectedSpell,JumpMode,PushMode` | `Combat` | Режимы ввода, активные кнопки |
| `Cells,CellsFull` | `World` + delta | Тень мира |
| `Actors` | `World.AllActors()` + `Anim` | Актёры и импульсы анимаций |
| `Log` | `Combat.Log.TakeLast(40)` | Панель лога |
| `Explosions,Cuts,Collisions,PropCmds` | `Drain*` | Одноразовые факты физики/разрушений |
| `HeightGrid,HeightGridW/H,TerrainVer` | `Surface.CornerHeight` (только при смене рельефа) | Сглаженная поверхность и heightfield физики |
| `MoveTiles,MoveJumpCells,MoveClimbCells,PlatformCells` | `World`/`PlatformZone` | Клетки зоны/прыжков/лазания/цены |
| `MoveZone*` (`Type,Cx,Cy,R,Budget,Version,HoleR,Disks,Holes,LandingPads`) | `World.MoveZoneMicro` | Зона хода: диски+дырки (контур рисует JS) |
| `MoveZoneDebug` | строки отладки | Окно отладки/📋 |
| `CastZone` | `Combat.CastZone` | Круг дальности выбранного заклинания |
| `DmStatus,CoreBuild` | `DM`, `WebBuild` | Статус мастера, сверка сборки |

### 4.4 Как устроена «зона хода» (самое чувствительное место)

1. **Правило** — C# `World.MoveZoneMicro(sfx, sfy, budget, self)` → `Navigation.BuildZone`: Дейкстра по микро-решётке (`Micro333` по умолчанию; альтернатива `Dense025`), вес = евклид в метрах, угловое правило. Возвращает `MicroZone`: диски `(x,y,r)` (r = бюджет − стоимость + `Pad`), `Holes` (стены/объекты/враги), `LandingPads` (площадки прыжков/лазания), `ClimbCells`, `JumpCells`.
2. **Кеш**: `World.MoveZoneMicro` кеширует по `(actorId, sfx, sfy, budget, discId, stand, zCm)`; инвалидация — `BumpNavVersion()` (есть точечные `BumpNavVersion(nearCell)`/`BumpNavVersionMove`). `NavVersion` едет в снапшот; клиент кеширует контур по `(version,type,budget,дырки,диски)`.
3. **Снапшот**: `UiInterop` кладёт `MoveZoneDisks`, `MoveZoneHoles`, `MoveZoneLandingPads`, `MoveJumpCells`, `MoveClimbCells`, `PlatformCells`. Контур в C# не считается вообще: растр `BuildOutline` удалён (мёртвый код), Core отдаёт диски и дырки.
4. **Клиент**: `bridge.js` вызывает `buildZoneOutline(disks, holes)` (`zoneOutline.js`, ~единицы мс), строит `zone` с `contains(px,py) = zoneAllows(zone, px, py)` (точное зеркало `FieldAllows`) и `ui.view._syncMoveHighlight(zone, hoverKeys, jumpKeys, climbKeys, {externalZone:true})`.
5. **Визуал**: `view3dZones.js` → `_syncMoveHighlight` → `_rebuildMoveHighlight` / `_rebuildPlatformHighlights`:
   - заливка + белая лента контура по `loops` (или круг по `cx,cy,r`);
   - квады/лента по клеткам `walkKeys`/`jumpKeys`/`climbKeys`;
   - для пропов/платформ — **квады на фактических верхних гранях** (`_propTopCorners` → `_propQuads` → `_syncPropQuads` каждый кадр, с соответствием вершин `qFieldCornerMap`).
6. **Hover/клик**: `view3d.js` проверяет валидность через `zone.contains` (гейт `ruleCore`), иначе fallback по `loops`/`moveHlSet`; клик уходит в C# и валидируется **тем же** `LandingRules`/`CanLand` (правило = визуал).
7. **Рельеф**: на картах с `ElevM > 0` (`World.HasTerrain`) зона строится через `PlatformZone.Costs` — цены в АП по поверхностям (шаг на холм 0.3 м = walk; уступ до 1.85 м = climb, с перчатками до 2.85 м; прыжок отдельно), а `view3d` рисует квад-заливку по walk-клеткам (`_addTerrainWalkFill`).

**Почему так:** растровый контур в WASM строился на каждый `Refresh()` и блокировал главный поток браузера (зависания, «телепорт» анимаций). Теперь C# отдаёт диски/дырки, а дешёвую геометрию рисует JS (~10 мс на сборку). Любая правка зоны должна сохранять паритет: C# `FieldAllows` ↔ JS `zoneAllows`, C# `CanLand` ↔ JS hover-гейт. Контракт проверяют `test/zone_outline.test.mjs`, `zone_visual_contract.test.mjs`, `nav_blazor_contract.test.mjs`, `xUnit NavigationTests/ZoneActorHoleTests`.

---

## 5. Основные игровые циклы

### 5.1 Ход игрока (внутри раунда)

1. Клик по канвасу → `UI.screenToGrid(sx,sy)` → `hover` (клетка + дробные `fx,fy,fz`) → `cb.onClick` → C# `GameLoop.HandleClick` → `Combat.HandleClick`.
2. Ветвление `Combat.HandleClick`:
   - `JumpMode` → `ClickJump` (валидация `SegmentClear` + `CanJumpTo`, затем `DoJump`).
   - `PushMode` → `ClickPush` (толчок пропа/актёра, 1 АП).
   - `SelectedSpell == null` → `ClickMoveOrAttack`:
     - атака если враг в `InReach`;
     - `Shift+клик` по разрушаемому пропу в упор → `DoAttackProp`;
     - соседний `CanClimb` → `DoClimb`;
     - исход в домене лазания вниз → `DoClimb`;
     - мирная карта → `ClickMoveExplore`;
     - карта с рельефом → `ClickMoveTerrain` (`PlatformZone.Costs`);
     - иначе `World.MoveZoneMicro(..., MoveBudgetM, ...)` → `LandingRules.TryLandToast` → `DoMove`.
   - иначе `CastSpell(actor, spell, x, y, fx, fy, fz)`.
3. Любое действие тратит АП через `SpendAp` и вызывает `AfterAction(actor)`:
   - если `actor.Ap <= 0` или `SkipTurn` → `Ui.EndPlayerTurn()` (в `UiInterop` → `Fire("endPlayerTurn")` → `bridge.endPlayerTurn()` → `dotnet.invokeMethodAsync('EndPlayerTurn')` → `GameLoop.EndPlayerTurnAsync`);
   - иначе `Ui.Refresh()` (новый снапшот).
4. `GameLoop.EndPlayerTurnAsync` (см. ниже) работает, пока `Combat.Busy` глушит клики.

### 5.2 Раунд (`GameLoop.EndPlayerTurnAsync`)

```
_roundRunning = true; Combat.Busy = true; Combat.Turn += 1
1. Союзники:     foreach ally → Combat.AllyTurn(ally)            (try/catch)
2. Мастер:       DM.RunRound(hero) → реплика/событие/действия   (try/catch)
3. Враги:        foreach enemy (не DmActed) → Combat.EnemyTurn  (try/catch на каждого)
                 кто DmActed — пропускает ход, DmActed=false
4. Мир:          World.TickFields()  (старение полей, PropagateFields)
                 World.TickWeather() (погода/ветер/удары)
                 Combat.ResolveDeaths(hero); проверка победы
5. Новый ход:    Combat.StartTurn(hero) → тик статусов, восст. MP, SkipTurn
                 Hero.Ap = PlayerAp (админка 1..9, дефолт 3)
                 CaptureSnapshot() (кольцо до 10 снимков)
finally:         _roundRunning=false; Combat.Busy=false; Finish() если Over; SyncUi()
```

Каждая фаза обёрнута в собственный `catch`, чтобы одна ошибка не убивала circuit Blazor
(раньше fire-and-forget Task молча ронял ядро). `Combat.SuppressTurnEnd` не даёт
действиям врагов/ИИ завершить ход героя.

`GameLoop.CanPlayerAct`: `!roundRunning && !Busy && !Combat.Over && Hero жив` и
(мирная карта — управляемый жив; бой — управляемый жив, `Ap>0`, `MoveBudgetM>0`).

### 5.3 Заклинание и превью (`PlanCast`)

- **Единый расчёт**: `Combat.PlanCast(actor, spell, tx, ty, fx, fy, fz)`:
  - дальность в метрах (3D, `CastDistM`, от точки стояния до точки клика на отрисованном рельефе `Surface.HeightAt`/`World.SpellZ`);
  - проверка `self`, линии видимости (`Visibility.Point`), занятости для `summon` (лимит 2 призыва);
  - форма `ShapeTiles` (`point/line/cone/zone` от дробной точки), `ResolveArea` (снаряд летит до первой преграды/завесы/существа — `ProjectileFlight`), честная геометрия `SpellGeo` (`disk/strip/ray`), `Hits` по геометрии (`GeoHits`) или по клеткам.
- **Превью**: `GameLoop.PreviewSpellClick` → `Combat.PreviewSpellClick` → `PlanCast` + `FillAimPreview` (шанс/подсказка/затенение). `bridge.previewCast` вызывает C#-метод `PreviewCast` (синхронно, иначе async) на hover; кеш по `stateSeq|x,y|px,py,pz`. `UI.updateAim` кладёт `aimGeo`, `aimTiles`, `aimLabel`, цвет клетки валидности.
- **Исполнение**: `CastSpell` → `PlanCast` → снять ману/`Facing`/`act` → для `summon` создать существо; для `air` повернуть ветер; `ApplyShape` (`Physics.ApplySpellToTile` по клеткам, комбо `ResolveCombo`, слэм `ResolveSlam`, урон/статусы/поля/толчки) → визуал `CastEffectPlan` (снаряд/луч/взрыв по `Geo`) → `ResolveDeaths` → `SpendAp`/`AfterAction`. Исключения логируются, `Busy` и АП освобождаются в `finally`.

### 5.4 ИИ (`Combat.EnemyTurn` → `AiAct`)

1. `AiConsiderStance` — сравнивает входящую угрозу (`Visibility`) стоя/в приседе; выбирает присед, если он реально режет угрозу и не мешает.
2. Цикл по заклинаниям: если дальность в метрах (`CastDistM`) ≤ `Range`, план `PlanCast` валиден и нет своих под удар — применяет, тратит ману/АП, ждёт `Wait(340)`.
3. Если цель в `InReach` (для `Reach>1` — в метрах, с проверкой `AimVisibility`) — атакует.
4. Если не в досягаемости — `AiMoveToward` (`Navigation.PickMoveToward` с зоной/бюджетом, `CanLand`), ждёт `moveMs`, снимает 1 АП.
5. `EnemyTurn` ставит `Ap = 3`, после завершения `AiAct` возвращает 3 (сброс на переходе ходов). `DmActed` снимает ход у врагов, которых уже двинул мастер.

### 5.5 Цикл отрисовки (браузер)

```
UI.start() → requestAnimationFrame(loop)  (js/ui.js)
  loop():
    UI.update(1/60)
      • факты взрыва/разрезов мира → ui.effects (boom/cut с seq)
      • dt * animSpeed; спад anim.act/hurt/slam; обновление effects/floats/comboFlash
      • WASD-панорама камеры
    UI.render()
      • syncCamera(); синхронный вызов view.sync({time, dt, moveZone, actors, effects, ...})
          view.sync():
            _rebuildSlabs() + _ensureTile(...)         # доска/стены/рельеф
            markers (огонь/лужи/облака) и вода (волны, гравитация)
            _paintInstances(...) и _syncMoveHighlight(...)  # зона хода + квады
            _syncCastZone / _syncAimGeo / _paintInstances (прицел)
            ховер: луч/BVH → _hoverShell.update / _updateHoverRing
            _syncActors(...):
                Ragdoll.update(dt)             # Cannon-шаг рэгдолла
                DebrisSystem.update(dt, world) # Cannon-шаг обломков
                для каждого актёра: модель/шаг/поворот/анимация/HP-бар/поза
            _syncPropBodies(dt)                # Cannon-мир пропов: статика, прокси, полёт, осадка
            _syncPropMeshes(); _syncPropQuads()# позы тел → меши, квады на крышах
            onGravityFieldTouched(); _syncFx(...); _syncLabel(...)
            _applyShadowFlags(); (кастомный depth-пасс); renderer.render(scene, camera)
    UI.refresh()/updateAim/пикинг — по событиям ввода; снапшоты C# приходят асинхронно через bridge.state()
```

`BoardView.renderFrame()` существует, но живой цикл `ui.render()` его не вызывает (отчёты
отладки специально обновляются в `sync`). Если добавляете логику «раз в кадр» для рендера —
**кладите в `sync`** и проверяйте, что `ui.render()` действительно дойдёт.

### 5.6 Цикл физики

- **C#**: пошаговая (дискретная) логика. «Физика» боя — `Physics.cs` (комбо, урон, слэм,
  отбрасывание). Позиция актёра — `PosFx/PosFy` (метры), анимация шага — `MovePath`.
  Гравитационные поля `gravity` влияют на `prоны` через `PropBodies`/`view3d`, а правила
  полёта/урона об препятствие считает `Physics.ResolveSlam`.
- **JS Cannon-es (60 Hz `FIXED_DT`)**: три потребителя одного адаптера `physics3d.js`:
  1. `PropBodySystem.update(dt)` — постоянные тела пропов, статика стен, прокси актёров,
     heightfield, кинематический полёт пропа (парабола + ручная детекция контактов →
     `CollisionFact`), зоны `gravity` через `_applyZoneGravity`; осадка → `RelocateSettle`.
  2. `DebrisSystem.update(dt, world)` — щепки взрывов/разрезов; ручной сон, кап 120,
     статика по сигнатуре мира; позы обломков → `DebrisPoses` → Core (диски занятости).
  3. `Ragdoll.update(dt)` — временный риг на время слэма (`Actor.Anim["ragdoll"]`),
     затем плавный возврат; если костей < 3 или нет бедер → `tumble`-фоллбэк.
- **Деградация**: `Ragdoll.update`/`syncActor` и `Debris.update` обёрнуты в `try/catch`
  с очисткой (`clearAll`/`clear`); ошибки не останавливают рендер.

---

## 6. Приоритеты/точки расширения

| Что меняем | Где |
|---|---|
| Заклинание, класс, существо, тип клетки, комбо, статус | `csharp/DivOS.Core/Config.cs` + при необходимости `Content.cs` |
| Карточка сущности (форма силуэта, модель, статик, тело) | `TileDef`-поля в `Config.cs` (+ фабрика в `view3dProps.js` для нового визуала) |
| Правила шага/лазания/прыжка/посадки | `World.cs` (`CanWalk/CanStand/CanClimb`), `World.Navigation.cs` (`FindPath`), `LandingRules.cs`, `JumpReach.cs`, `PlatformZone.cs`, `Navigation.cs` |
| Урон/статусы/комбо/слэм | `Physics.cs` |
| Клик/атака/каст/ход ИИ | `Combat.cs` (`HandleClick`, `Click*`), `Combat.Cast.cs` (`PlanCast`, `ApplyShape`), `Combat.Ai.cs` (`AiAct`) |
| Раунд, god-режим, снапшоты | `GameLoop.cs` |
| Мастер/режиссёр | `DM.cs`, `Director.cs` |
| Новый DTO/поле снапшота | `StateDtos.cs` + `UiInterop.BuildState`/`BuildActor`/`ToCellDto` (+ `MetaBuilder` для меты) → `bridge.js` → `ui.js`/`view3d*` |
| Новый метод `BoardView` | функция в соответствующем `js/view3d<Theme>.js` (`fn(view, ...)`) + тонкий делегат в `view3d.js`; не забыть лимиты строк |
| Новый ховер-пик/разбор грани | `hoverPick.js`, `view3dHover.js` |
| Новая зона/подсветка | `zoneOutline.js`/`zoneShapes.js` (чистая геометрия) + `view3dZones.js` |
| Новый эффект/снаряд | `view3dFx.js` + `UiInterop.CastEffectPlan`/`FxDto` |
| Отладочный отчёт в админке | `view3dDebugReports.js` (`set<Feature>Debug`/`_<feature>ReportText`) + чекбокс в `js/bridgeAdmin.js` (секция «Вид») |

---

## 7. Все фоллбэки и деградации

> Правило: отказ не должен ронять кадр или игровой цикл; ошибка логируется, а система
> переходит на безопасное поведение.

### 7.1 Мастер и LLM

- **LLM → скрипт**: `DM.CallLLM`/`DM.Ping` в WASM-сборке заглушены (`Ping=false`,
  `CallLLM` бросает `NotImplementedException`). `DM.RunRound` при включённом LLM получает
  `llmOk=false` и уходит в `ScriptedRound`; при исключении — `Toast` и снова `ScriptedRound`.
- **`Director`**: `FallbackDirector` при `null`/исключении основного режиссёра вызывает
  `ScriptedDirector` (`LastSource` = `script`).
- **Встроенный мастер**: `ScriptReplies` (ответы на вопросы) и пул фраз раунда.
- **Нет ответа от мастера**: `GameLoop.AskDM`/раунд ловит исключение → сообщение в чат
  и продолжение игры.
- **Статус мастера**: `offline`/`scripted`/`thinking`/`online`, отображается в `dmStatus`.

### 7.2 Браузерное окружение (JS)

- **WebGL**: `BoardView._tryRenderer` пытается `webgl2`, затем `webgl`; при отсутствии/ошибке
  `renderer=null` — симуляция и UI работают, рендер пропускается.
- **Web Audio**: `SoundEngine` при отсутствии `AudioContext`/`webkitAudioContext` молча
  отключает звук; звук разблокируется по первому жесту (`pointerdown`/`keydown`).
  Ошибки `voice.play()` намеренно проглатываются.
- **`localStorage`** (настройки, hp-бары, зона, отладка, админка): все чтения/записи в `try/catch`.
- **Повторный `init` моста** (старт → игра → «Заново»): прошлая сессия гасится `ui.dispose()`,
  `sessionAc.abort()` снимает все глобальные слушатели; WebGL-контекст освобождается
  (`forceContextLoss`), чтобы не упираться в лимит контекстов.
- **Boot-контракт** (`bootContract.js`): `window.__DIVOS_BOOTED` и `__DIVOS_META_OK` — для
  CI `tools/ci/boot-probe.mjs`; если первый state упал, `requestFullCells` просит полный снимок.
- **Delta-клетки**: при неполной тени, ошибке применения или смене мира/размера клиент
  запрашивает `RequestFullState` (повторно — только после полного снимка).

### 7.3 Модели и визуал

- **glTF героя**: `loadHeroGltf` при ошибке загрузки логирует `fallback to primitives` и
  возвращает `null`; для модели `procedural: true` (`capsule` — «Простой») `_actorModelKind`
  возвращает `capsule` (процедурная капсула-актёр); до загрузки glTF герой рисуется
  процедурным humanoid'ом (`_makeHumanoidActor`).
- **Skinned-враги**: если шаблон модели ещё не загружен (`_enemyGltfs[modelId]` пуст),
  `_actorModelKind` → `humanoid` (процедурная фигура с аксессуарами).
- **Аксессуары врагов**: `decorateHumanoid`/`decorateSlime`/`decorateHeroGltfEnemy` —
  процедурные меши поверх базовой модели; ошибка не мешает отрисовке.
- **Рэгдолл**: если у героя < 3 найденных костей или нет `hips` → `buildTumbleRig`
  (кувырок одного тела); при ошибке физики `Ragdoll.update/syncActor` ловят исключение,
  сбрасывают состояние (`clearAll`) и актёр возвращается к процедурной анимации.
- **Обломки**: ошибка `Debris.update` → `Debris.clear()`, рендер продолжается.
- **Стража позы** (`poseGuard.js`): правила `finite/upright/above-floor/body-above-feet`;
  при нарушении актёр возвращается в домашнюю позу (`capturePoseHome`), курс/yaw и клетка
  сохраняются. Отключается настройкой `PoseGuard`.
- **Процедурные модели**: `_makeHumanoidActor`/`_makeSlimeActor`/`_makeElementalActor` —
  полностью процедурные меши для всех, у кого нет glTF.
- **Тени**: родной depth-пасс three по умолчанию; `setShadowCustomPass(true)` — запасной
  ручной пасс (галка админки). Фрустум солнца всегда подгоняется под доску (`_fitSunToBoard`),
  иначе была пустая карта теней (регрессия #204). При `sunShadows=false` тени выключаются.
- **Ховер**: вызов целиком обёрнут в `try/catch`; ошибка сохраняется в `_hoverLastError`
  и отображается в отладочном отчёте, но не ломает кадр.
- **Цвета стихий**: мета (`world.meta.elements`) первична, `ELEMENTS` в `config.js` —
  явный fallback для headless/ранних кадров; `elementColor()` возвращает `#fff` при отсутствии.
- **Тайлы**: мета `meta.tiles` первична (`meta` моста → `cellDelta.tileMetaOf`); при отсутствии
  карточки — `FALLBACK_TILE` в `cellDelta.js` (нейтральная клетка) / `TILES` из `config.js`
  для палитры и идентичностей тайлов (`view3d.js`, `view3dProps.js`).
- **Карточки пропов**: `propFootprint`/`debris`/`propBodies` читают карточку из меты;
  табличные `bodySpec`/`propStaticHalf`/`footHoleSpec` — fallback для тайлов без карточки.
- **Звук мастера**: `playMaster`/`voice` тихо игнорируются, если файл/голос недоступен.

### 7.4 Игровой цикл и вход

- **Ошибки фаз раунда** (`GameLoop.EndPlayerTurnAsync`): каждая фаза (союзники, мастер,
  враги, поля/погода, `StartTurn`) в собственном `try/catch` с записью в Console/лог;
  игра продолжается.
- **Ошибки команд Game.razor**: `[JSInvokable]`-методы обёрнуты в `try/catch`, исключение
  пишется в консоль, JS-мост не падает. `SafeAsync` — для `AskDM`/`EndPlayerTurn`.
- **`Blazor ErrorBoundary`** (`App.razor`): при сбое панели показывает кнопку
  «Продолжить» (`RecoverPanel`), поле на JS продолжает работать.
- **`UiInterop.Fire`**: ошибка `InvokeVoidAsync` логируется, не пробрасывается.
  **`AudioInterop.Fire`**: `JSException`/`ObjectDisposedException` проглатываются.
- **`World.CanJumpTo`**: локальный `try/catch` не нужен, но `JumpReach.Targets` использует
  `_gate` и лениво пересчитывает кеш; при сомнении — `JumpReach.Clear(world)`.
- **Мирная карта** (`Peaceful`/`ExplorePeaceful`): раунды, вражеские ходы и лимит АП
  отключены; ходьба без ограничения зоны; при выключенной динамической погоде —
  `weather=clear`, `nextWeather=clear`.
- **Настройки**: если `loadSettings` вернул `null` — используются значения `SettingsDto` по
  умолчанию; если LLM выключен — сразу `"scripted"` и сообщение встроенного мастера.
- **Карта из редактора**: непроходимый/занятый спавн героя → первая свободная клетка
  (`FindFreeCell`); невозможные спавны врагов пропускаются.
- **Пустой `World`/`Combat` в headless**: `NoopUi` (включая флаг `ThrowOnCastEffect` для
  тестов отказоустойчивости) и `NoopAudio` в `IUi.cs`.

### 7.5 Навигация и физика

- **Пропадание цели игрока**: `Combat.EnemyTurn`/`_SyncOutcome` ставят `Over=true`,
  `Outcome="defeat"`.
- **Нет пути/клетка занята**: `LandingRules.Toast` даёт понятный текст отказа
  («занято», «далеко», «не тот уровень»); `ClickMoveExplore`/`ClickMoveTerrain` — тосты.
- **`query ?v=` и кэш модулей**: все импорты семейства `view3d*` обязаны иметь одинаковый
  specifier (иначе в браузере появляется второй экземпляр модуля со своим кешем сетки).
  Это проверяет `test/view3d_split.test.mjs` и `import_lint.test.mjs`.
- **`view3d` ошибки отдельных подсистем**: `_syncCastZone`, `_syncAimGeo`, `_syncPropBodies`,
  `_syncPropQuads`, `_syncActors` (ragdoll/debris), `_syncFx` обёрнуты в `try/catch` с
  `console.error`; кадр и остальные подсистемы продолжают работать.

---

## 8. Контракты и инварианты (не ломать)

1. **C# Core — единственный источник игровых правил.** JS не должен считать проходимость,
   зону хода, урон или каст. В `bridge.js`/`ui.js`/`view3d*` только отображение DTO.
2. **Позиция актёра в C#** — `PosFx/PosFy` (метры, центр тайла = целое). `X/Y`, `Mx/My`
   производные. Прямая математика `(Mx-1)/3` запрещена вне `MicroGrid` (гвард `RefactorTests`).
3. **Правило = визуал**: C# `FieldAllows`/`CanLand` и JS `zoneAllows`/hover-гейт должны
   совпадать; тот же принцип для `PlanCast` и `PreviewCast`, `Surface.cs` и `terrainSmooth.js`,
   `Config` и `MetaBuilder` (golden-meta parity).
4. **Мета первична для JS-носителей**: новые поля карточек идут через `TileDef` → `TileMetaDto`
   → `MetaBuilder` (белый список) → `meta` снапшота → `config.js` fallback/parity-фикстура.
5. **Delta-клетки**: новое поле `CellDto` обязано быть учтено в `UiInterop.SameCell`, иначе
   дельта не поедет (ловит `CellDeltaTests`).
6. **Одноразовые факты** (`DrainExplosions/Cuts/Collisions/PropCommands`) дренатся ровно один
   раз в `BuildState`; повторы дедуплицируются на клиенте по `seq`.
7. **Модули `view3d`**: один метод — одно место; одинаковый query `?v=`; лимиты строк
   (`view3d.js ≤ 1000`, модуль ≤ 900); контракт — функции-модули `fn(view, ...)` + автоматические делегаты (`DELEGATE_MODULES`), без `Object.assign` и `*Methods`.
8. **Тесты обязательны**: `node test/run-all.mjs` (JS-контракты рендера/UI + `dotnet test csharp/DivOS.sln`).
   Запускать **вне песочницы** (`required_permissions:["all"]`), иначе MSBuild зависает.

---

## 9. Отладка и диагностика

- **Админка** (кнопка «Админ» / `P`): режимы спавна/удаления/управления врагом/взрыва, откат
  на N ходов (`GameLoop.GodRewind`), ручной конец хода, слайдеры `TuneJump/TuneMove/TuneAp`,
  галки «Вид» (подсветка зоны, тени, отладки).
- **Чекбоксы отладки** (`tune<Feature>Debug` в `js/bridgeAdmin.js`, секция «Вид»): `ShadowDebug`,
  `GravityDebug`, `HoverDebug`, `PropQuadDebug`, `VisibilityDebug`; отчёты обновляются в
  `view3d.sync` каждые ~20 кадров. Для новой сложной фичи — **обязательно** добавить
  `set<Feature>Debug` + `_<feature>ReportText` по правилу `AGENTS.md`.
- **F8 / бейдж сборки**: `view3d._debugBadge` показывает сборку рендера, сборку работающего
  C#-ядра (`window.__divos.coreBuild`) и последнюю позу рэгдолла; расхождение = устаревший
  `.NET`-кэш.
- **`__divosZoneDebug.copyZoneSnapshot()`** / кнопка «📋»: снапшот диагностики зоны хода
  (диски/дырки/петли/провалы под поверхность/типы клеток bbox) в буфер обмена/консоль.
- **`zoneDebug.js`**: кольцевой лог `divosZoneDebugLog` в localStorage + опциональный
  POST на `http://127.0.0.1:9876/zone-debug` (отключается ключом `divosZoneRelay=0`).
- **Консоль `window.__divos`**: `ui`, `world` (ShadowWorld), `mirror`, `shadows`, `zoneDebug`.
- **`CoreProbe.razor`/`CoreSnapshot.cs`**: отдельная Blazor-страница-смоук ядра (сейчас в
  роутинг не подключена — `App.razor` рендерит только `Game`): стартовая карта + огненный шар
  по нефти → комбо «Взрыв». `CoreSnapshot.Capture()` можно вызывать из тестов/инструментов.
- **Тесты**: `test/run-all.mjs` гоняет 49 JS-сьютов (`node --import ./test/strip-query.mjs` снимает
  `?v=`; `test/strip-query-hook.mjs` направляет импорты из `csharp/DivOS.Web/wwwroot/js/` в корневые `js/`)
  и `dotnet test csharp/DivOS.sln -c Release`. `DivOS.Core.Tests` содержит золотые контракты
  (`MetaGoldenTests`, `SurfaceTests`, `NavigationTests`, `ZoneActorHoleTests`, `CellDeltaTests`,
  `RefactorTests`, `SpellGeoHitsTests`, `PropImpactTests`, `TuningGoldenTests` и др.; 455 тестов
  в 54 классах).
- **Поведенческие тесты моста и рендера** (этап 4): `test/bridge_harness.mjs` — лёгкое headless-окружение
  (DOM/Canvas/window/localStorage + `dotnet`-мок) с `bootBridge({ id, meta })`, `cellDto(x, y, o)`,
  `heroDto(o)`. 9 сьютов (`boot_contract`, `bridge_ui_shell`, `cast_zone`, `free_world_infra`, `hp_bars`,
  `nav_blazor_contract`, `session_lifecycle`, `spell_preview_contract`, `state_delta`) запускают живой
  `bridge.js`/`ui.js`/`BoardView.prototype` и проверяют рантайм, а не регулярки по исходникам.
  Для проверки поведения **не пишите** source-contract-тесты (`readFileSync` + RegExp по `.cs`/`.js`);
  `readFileSync` допустим только для фикстур (`golden-*.json`), проверки импортов/структуры или
  явных xUnit-контрактов, которых нельзя достичь из JS.

---

## 10. Частые ловушки (на чём горели)

- **ReferenceError из-за вынесенного хелпера**: в `view3dZones.js` `r3` был определён только
  в `view3dZoneDiagnostics.js` — `_propTopCorners` падал на каждой клетке с пропом, из-за
  чего `_rebuildPlatformHighlights` срывался и все квады прыжков исчезали. Проверяйте, что
  метод/хелпер определён **в том модуле/скоупе**, где вызывается, а не «где-то рядом».
- **Потерянный `view` в функциях-модулях**: в `view3d*.js` методы получают `view` первым
  аргументом; внутри модуля хелперы и вызовы делегатов должны явно идти через `view.*`
  (`view.qFieldCornerMap(...)`, `view.cellPos(...)`). В тестах с моками это не видно,
  поэтому **прогоняйте реальный прототип `BoardView`** или E2E-проверки.
- **Моки скрывают падения**: `test/prop_quads.test.mjs` использовал заглушки, поэтому
  потерянный `view`/`r3` не ловились. Добавляйте интеграционный тест на живой
  `BoardView.prototype` (или headless `bridge_harness.mjs`).
- **Импорт `?v=`**: новый импорт между `view3d*` без того же `?v=…` создаёт второй экземпляр
  модуля и таинственные «замороженные» кеши. Следите за `test/view3d_split.test.mjs`.
- **Зона хода через JS**: нельзя возвращать локальный JS-расчёт зоны/прыжков в `ui.js`
  (`highlightMove` больше ничего не считает — только DTO ядра). Иначе «правило ≠ визуал».
- **Хрупкий JS-тень vs C#**: `ShadowWorld` намеренно **без правил** (`canEnter/actorAt` удалены);
  не добавляйте туда игровую логику.
- **Новый тип сущности** — через карточку `TileDef`, а не if-цепочки по именам в JS/C#.
- **Тесты «паритета»**: меняете `Config`/`Surface`/`Navigation` — обновите golden-фикстуры
  (`tools/gen-golden-meta.mjs`, `test/fixtures`) и прогоните обе стороны.

---

## 11. Резюме для нового агента (чек-лист)

1. Определите слой: правило → `DivOS.Core`; доставка → `DivOS.Web` DTO/`UiInterop`; картинка →
   `view3d*.js`/`ui.js`; ввод → `bridge.js` + `Game.razor`.
2. Найдите текущий аналог (`grep` по имени фичи в Core и в `bridge.js`) — почти всё уже имеет
   паттерн (карточка/снапшот/событие).
3. Сохраните invariants раздела 8 (мета, delta, `rule = visual`, лимиты `view3d`-модулей, единый query).
4. Добавьте отладочный отчёт/чекбокс для сложной визуальной или расчётной фичи.
5. Прогоните `node test/run-all.mjs` вне песочницы; при изменении C# — убедитесь, что
   xUnit-тесты зелёные.
6. Обновите релевантные доки (`game-logic.md`, `entity-cards.md`, `known-bugs.md`,
   `development.md`) и, при необходимости, этот справочник.

## 12. Аудит кода, реестр настроек и план сокращения

### 12.1 Аудит (статус: актуально на 2026-12-28, после этапов 3–5)

| Область | Модули | Объём исходников | Статус аудита |
|---|---|---|---|
| Core (правила) | `csharp/DivOS.Core/` (46 `.cs`) | ~8 372 строки | Источник истины; аудит не требует |
| Web (Blazor + bridge) | `csharp/DivOS.Web/` (12 файлов: 8 `.cs` + 4 `.razor`) + `bridge.js` | 2 709 строк (2 099 Web + 610 bridge) | В работе |
| JS-рендер | `js/*.js` (57 своих, без vendor) | 14 848 строк | Трещотка линий активна; дубли ≤ 0.29% |
| Тесты | `test/*.mjs` (56) + C# xUnit (55 `.cs`) | ~17 646 строк (8 473 JS + 9 173 C#) | 49 сьютов + 455 xUnit зелёные |
| Tools/CI | `tools/` (13 `.mjs`), `.github/` | 2 317 строк | `check-discipline` (budget/jscpd/tsc/knip) внедрён |

Пороги `tools/ci/budget.json` (`js: 14848`, `core: 8383`, `web: 610`, `tests-js: 8473`,
`tests-cs: 9215`, `tools: 2317`) считают `web` как один `bridge.js`, подсистемы моста (`js/bridge*.js`)
входят в `js`, а `core`/`tests-cs` —
рекурсивным обходом (с `obj/`), поэтому для C#-областей они на десятки строк больше
исходников; таблица выше — по исходным файлам без `bin/obj`.

Итого своего кода: **~25,6 тыс. строк** рантайма (Core 8,4k + Web/bridge 3,5k + JS 13,6k) и
**~20 тыс. строк** тестов/инструментов.

**Геометрия: правило в Core, рендер в JS:**
- Правило посадки и прицела — только C# (`Navigation.MicroZone.FieldAllows`/`CanLand`, `LandingRules`, `Combat.PlanCast`). Это единственный источник вердикта клика.
- Визуальная геометрия — только JS (`zoneShapes.js`, `castZone.js`, `zoneOutline.js`): контур зоны и превью каста рисуются на клиенте из дисков/дырок и параметров спелла. Это слой рендера, а не второе правило; точного паритета полигонов не обещаем (hover-гейт — приближение).
- Мёртвый C#-растр `Navigation.BuildOutline`/`Morph`/`Chaikin` удалён: Core больше не строит полигоны.
- Оверлеи (`OVERLAY_LIFT`, `OVERLAY_ORDER`) живут в JS `boardGeom.js` без зеркала в Core.

### 12.2 Реестр настроек (только визуал и физика, геймплейные константы не трогаем)

**Реализовано полностью:** `csharp/DivOS.Core/Tuning.cs` — единственный источник; `js/tuning.js`
генерируется через `test/fixtures/golden-tuning.json` и `tools/gen-tuning.mjs` (как `config.js`).
Сейчас в реестре **78 параметров** в 11 группах: `OVERLAY_LIFT` (22), `Оверлеи` (2),
`Ховер-маркер` (10), `Ховер shell` (5), `Камера` (6), `Свет и тени` (8), `Эффекты` (3),
`Квады пропов` (1), `PropBodies` (15), `Ragdoll` (5), `Обломки` (1).

Ключ вида `группа.имя`, тип `float | int | bool | enum`, значение по умолчанию, min/max/шаг,
группа, подсказка на русском, область действия (`visual | physics`), флаг `TouchesGolden`.
Геймплейные константы (АП, урон и т.п.) в реестр намеренно не входят.

- Код читает `tuneValue('группа.ключ')`; `OVERLAY_LIFT` в `boardGeom.js` — живые геттеры,
  `propBodies.js`/`ragdoll.js`/`view3d*` берут значения через реестр.
- Админка → «Тюнинг (визуал и физика)» строится из реестра автоматически (`initTuningPanel`
  в `js/bridgeSettings.js`): группы, поиск, подсветка изменённых, сброс, `localStorage` (`divos_tuning`,
  переопределения не трогают снапшоты/Core). Кнопка «Скопировать для агента» кладёт markdown
  с параметрами (`ключ: дефолт → новое`), сборкой и комментарием.
- Процесс фиксации: `Tuning.cs` → `DIVOS_WRITE_GOLDEN=1 dotnet test --filter TuningGoldenTests` →
  `node tools/gen-tuning.mjs` → при `TouchesGolden` осознанное обновление golden → тесты.
- Страж актуальности — `test/tuning.test.mjs` (`--check`), `test/config_generated.test.mjs`.

### 12.3 CI-трещотки (первым PR саги «Сокращение»)

- **Бюджет строк по областям** — файл бюджета в репо; превышение только осознанным обновлением с комментарием, как golden.
- **Трещотка дублей** (jscpd по JS, аналогично по C#) — доля дублей не растёт.
- **Трещотка типизации** — число файлов под `// @ts-check` только растёт; новые модули — сразу строго; `tsc --noEmit --allowJs --checkJs` в CI. Типы DTO и конфига (`.d.ts`) генерируются из C# по образцу `gen-config`.
- Все вышеперечисленное — dev-инструменты CI, в рантайм не попадают.

### 12.4 План саги «Сокращение» (ориентир 26k → ~23k → ~20k своего кода)

1. **Геометрия остаётся в JS-рендере; Core-дубль удалён** (решение юзера 2026-12-28). В C# остаётся SSOT правил (`LandingRules`, `MicroZone.FieldAllows/CanLand`, `Combat.PlanCast`, `Combat.CastDistM`), а полигоны/контуры — клиентский визуальный слой (`zoneOutline.js`, `castZone.js`), поскольку в будущем Unity-переносе меш-геометрия всё равно уйдёт в движок, а не в headless Core. Мёртвый C#-растр `BuildOutline`/`Morph`/`Chaikin` и `MicroZone.Loops` удалены, `withLoops` убран из `BuildZone`/`MoveZoneMicro`. `World.RelocateReachM()` читает `Config.SPELLS["relocate"].Range` вместо хардкода `9.0`. **Выполнено (2026-12-28).**
2. **Мёртвый код и дубли** — по аудиту: knip для JS, неиспользуемые private/internal для C#; частично закрыто трещотками `knip`/`jscpd` в `check-discipline.mjs`.
3. **Mixin'ы `view3d*` через прототип → функции-модули `fn(view, ...)`** (решение юзера 2026-12-27, вариант A; требуется и для TS). **Выполнено (2026-12-28):** все 15 модулей переведены пачками по 1–5; `Object.assign` в `view3d.js` удалён, legacy-`*Methods` нет; делегаты устанавливаются автоматически (`DELEGATE_MODULES` в `view3d.js`). Страж — `test/view3d_split.test.mjs`.
4. **Source-contract тесты → поведенческие.** **Выполнено (2026-12-28):** добавлен `test/bridge_harness.mjs` (headless DOM/Canvas/window/localStorage + `dotnet`-мок, `bootBridge`/`cellDto`/`heroDto`, без `jsdom`); 9 сьютов переведены на живое исполнение ES-модулей (`bridge.js`, `ui.js`, `BoardView.prototype`). Регулярки по исходникам для проверки рантайма запрещены (правило в `AGENTS.md`); `readFileSync` остался для фикстур, структурных/импортных проверок и xUnit-контрактов.
5. **Разрез монолитов Core** — **выполнено (2026-12-28):** `World.cs` (1 327 строк) и `Combat.cs` (1 181 строка) разрезаны дословным переносом на `partial`-классы по доменам (`World.Fields/Props/Geometry/Navigation.cs`, `Combat.Cast/Ai.cs`); `Navigation.cs` (529 строк) — на `Navigation.Disc/Zone/Dijkstra/Ai/Build.cs`. Поведение и API не менялись; страж `DijkstraHeapParityTests` проверяет `World.Navigation.cs` и `Navigation.Dijkstra.cs`.
6. **Вынос мирного режима из `Combat.cs`** — **выполнено (2026-12-28):** мирный полигон (`World.ExplorePeaceful`, ветки в `ClickMoveOrAttack`/`ClickJump`/`ClickPush`/`SpendAp`/`AfterAction`) вынесен в `PeacefulMode.cs` (комната `PeacefulMode`, делегат `Peaceful.Enabled`, бесплатные действия без АП, без `EndPlayerTurn`). `Combat.cs` остаётся только за боем; `ClickMoveTerrain`/`ApplyTerrainPlan` сделаны `internal` для вызова из `PeacefulMode`. Переименование `Combat` в обобщённое имя не планируется (большой рефакторинг `GameLoop`/`Game.razor`/тестов, выходит за рамки «Сокращения»).

7. **Модуляризация `bridge.js`** — **выполнено (2026-12-28):** монолит (1 426 строк) разбит на координатор `bridge.js` (610 строк: `init`/`meta`/`state`, `mirror`/`cb`, батч-факты физики, `applyActor`) и 7 подсистем `js/bridge*.js` под `// @ts-check` (`bridgeShadow`, `bridgeZones`, `bridgeFx`, `bridgeAdmin`, `bridgeHotkeys`, `bridgeSettings`, `bridgeTemplate`). Все экспорты моста и контракты C#/тестов сохранены; интероп C# → JS не менялся.
8. **Замены библиотеками** — только после согласия юзера по каждой (Clipper2 для полигонов, three-mesh-bvh для пикинга, cannon-es уже используется).
9. **Типизация JS-ядра (`hoverPick`, `cellDelta`, `castZone`, `jumpReach`)** — **выполнено (2026-12-28):** четыре модуля логики переведены под `// @ts-check` с JSDoc-типами (`tsc --noEmit` зелёный); трещотка строгих JS-файлов поднята с 9 до 13.

10. **Этап 5 (C# Core `Combat`/`Navigation` + общие test helpers)** — **выполнено (2026-12-27, коммит `4f843d4`):** в `Combat.cs` выделены общие хелперы (`TargetPoint`, `ApplyTerrainPlan`, `FirstBlockRay`), в `Navigation.cs` убраны дубли «минус-дисков»/точек, в `NoopUi` методы сделаны `virtual` (для записывающих заглушек), добавлен `TestHelpers.cs` (111 строк: `FastCombat`, `ToastRecordingUi`, `FloatRecordingUi`, `CastRecordingUi`, `TestGame.Open14/Wall14/Crate14/Open20/Open20Props`) — 32 тестовых файла используют общие хелперы; 469/469 xUnit и JS-тесты зелёные, поведение/API не менялись.

Модуль типизируется (JSDoc + `@ts-check`) в тот момент, когда его чистят. Типизировать то, что будет удалено, не нужно.

В каждом PR: баланс строк `+/−`, почему не подошла библиотека, CI зелёный (`node test/run-all.mjs` + `dotnet test`), boot-probe и visual-probe не сломаны.

## 13. Аудит 2026-12-29: карта приоритетов (по критике cloud-агента)

Пересмотрён на живом коде (`cf13685`) после внешней критики. Главный вывод cloud-агента
верен в формулировке и подтверждён фактами: **качество агента определяется тем, читал ли
он `AGENTS.md`/`docs` перед первой правкой.** Ниже — исправленная карта приоритетов
(«Сокращение»: стратегия — **снижать** budget, а не повышать его) и то, что уже применено.

### 13.1 Три признанные ошибки первой оценки (все проверены на коде)

1. **`World = 1393`, не 1420.** В 1420 я неверно прибавил `WorldTuning.cs` — это
   **отдельный `sealed class` (27 строк)**, а не `partial` класса `World`; он не
   входит в монолит `World`. Правильная база — 1393 (World.Fields/Props/Geometry/Navigation).
2. **`Config` → `Tuning` нарушает `AGENTS.md`.** Реестр `Tuning` = **только визуал и
   физика**; геймплейные константы (АП, урон) **намеренно исключены**. Верный фикс для
   статичного `Config` — **де-статификация** (ввести в граф зависимостей через
   `Game`/контекст), а не перенос в `Tuning`. Перенос в реестр сделал бы геймплейные
   константы крутимыми в админке — против решения 2026-12-27.
3. **Не «`docs/ARCHITECTURE.md`» — файл уже есть (`docs/architecture.md`).** Отдельный
   документ дублировал бы его, а APFS case-insensitive дал бы коллизию имён. Поэтому
   **вклеиваем раздел в существующий файл** (этот §13), а не создаём новый.

### 13.2 Карта приоритетов

**P0 — микро-фиксы (безопасно, без изменения поведения), применены в этом коммите:**
- `FxDto.Kind`: **единственное публичное поле среди 163 членов DTO** (`Interop/StateDtos.cs`)
  → переведено в свойство `get; set;`. Все 5 построений (`UiInterop.cs` L27/28/38/59/60/63)
  — через object-initializer, пост-конструкций мутаций нет, `FxDto` сразу улетает в `Fire("fx", …)`.
  Поле в C#↔JS-мосту — смрад сериализации (JSInterop гарантированно мариалит свойства,
  поля — по-разному); фикс = 1 строка, ноль риска поведения.
- **NuGet-аудит** добавлен в `ci-csharp.yml` как **report-only** (`dotnet list … package
  --vulnerable --include-transitive`), `|| true` — не валит CI и **не блокирует пуш в dev**.
  `NU1903` транзитивный (через `AspNetCore.Components`), не из наших прямых зависимостей;
  переключить на `--fail-on` после первого чистого прогона.

**P0 — отклонено (код-проверено, нельзя так):**
- **Массовый `get; set;` → `get; init;` по всем 163 членам `StateDtos.cs` — НЕ ДЕЛАТЬ.**
  DTO строятся паттерном **builder**: после `new GameStateDto {…}` идут присваивания
  `state.CellsFull=…`, `state.HeightGrid/HeightGridW/HeightGridH=…`, `state.Terrain=…`,
  `state.ZoneOnObject=…`, `state.MoveZone* = …` (`UiInterop.cs` L113–239), а также
  `MetaBuilder.cs` L128/147 (`dto.Dmg=`, `dto.Body=`) и `PlanResultDto` (L313–325).
  `init`-аксессоры **запрещены после конструктора** → сборка красная (CS9209). Реальный
  аномалии было только одно — поле `FxDto.Kind`; остальное уже свойства. Иммутабельность
  границ не вводится массово; при необходимости — осознанным рефакторингом builder →
  object-initializer (отдельный PR, не в «Сокращение»).

**P1 — де-статификация `Config` (геймплейные константы).** Не `Tuning` (см. §13.1.2), а
  ввод в граф зависимостей через `Game`/контекст. Большой рефакторинг `GameLoop`/`Game.razor`/
  тестов — отдельный эпик, не микро-фикс.

**P1 — декомпозиция `World`/`Combat`** уже запланирована в `docs/nav-refactor-plan.md`
(→ P1). Крупный, но готов план; не P0.

**P2 — `js/view3dHover.js` (882 стр., ~57 байт/стр.) — крупнейший JS-монолит по байтам.**
Скорее всего, встроенная таблица данных. Разбор на «логика + таблица-фикстура» — P2,
только после того как ядро типизации доведено (этап 5).

### 13.3 Что изменено этим коммитом (проверено сборкой)

- `csharp/DivOS.Web/Interop/StateDtos.cs:265` — `FxDto.Kind` поле → свойство.
- `.github/workflows/ci-csharp.yml` — NuGet-аудит, report-only.
- `docs/architecture.md` — этот раздел §13.

Ничего в Core, геймплейных константах и budget-порогах не тронуто: `Tuning` остаётся
визуал/физика, Core `netstandard2.1`/`LangVersion 9.0` не повышен, `m109`/`m193` не
меняются. Игра собирается и запускается для ручной проверки перед пушем в `dev`.
