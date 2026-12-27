# Карточки сущностей (принцип 6 саги) — спецификация

> Цель: **новый тип сущности = одна запись-карточка** (в `Config.TILES` ядра),
> а не PR в пять файлов. Ревью (2026-11-29, второй агент): пер-типное
> поведение было размазано if-цепочками в двух языках (~12 точек), слой
> карточек объявлен, но не построен. Эта спека его строит.

## Принцип

Карточка = **данные на TileDef**. Код-носители (ZoneHole, footprint, статик
физики, модель, тело) читают карточку и НЕ знают имён сущностей. If-цепочка
по именам — запах: её место в карточке.

## Поля карточки (TileDef, C#; зеркала — TileMetaDto → mirror.tiles → config.js)

| Поле | Смысл | Носитель, который читает |
|---|---|---|
| `Model` | хинт модели рендера (bush/crate/barrel/crystal/lowWall/…) | `view3d._makeObjectMesh` (фабрики остаются в JS) |
| `Movable` | подвижный проп (живое тело, перестановка, пуш) | `Props.IsMovableProp`, `props.js MOVABLE` (фаза 2) |
| `FootShape`+`FootR/HalfW/HalfH/CornerR` | силуэт дырки зоны хода | `ZoneHole.ForCell`, `propFootprint` |
| `PlatformShape`+`PlatformR/HalfW/HalfH/CornerR` | площадка прыжка на крыше | `ZoneHole.ForPlatform`, `propFootprint` |
| `StaticHalfX/Y/Z` | полуразмер статик-бокса обломков | `debris.propStaticHalf` |
| `Body` | живое тело физики: Shape/Half/Mass/FlightImpact | `propBodies.syncProps` (карточка переопределяет `bodySpec`) |

Конвенции форм (золотые значения неизменны):
`circle(r)` · `roundRect(halfW, halfH, cornerR)` — те же SDF, что в ZoneHole.

## Носители, переведённые на карточки (этот PR)

1. `ZoneHole.ForCell` / `ForPlatform` (C#) — if-ы по BARREL/CRATE/CRYSTAL/STONE убиты.
2. `Props.IsMovableProp` (C#) — `tile.Movable`.
3. `propFootprint.js` (JS-зеркало ZoneHole!) — читает `t.tile.foot*` из меты ядра.
4. `debris.propStaticHalf` (JS) — читает `t.tile.staticHalf*`.
5. `view3d._makeObjectMesh` (JS) — диспетч по `t.tile.model`, фабрики — в JS.
6. `propBodies` (JS) — `syncProps({…, body})` принимает карточку тела из меты;
   табличный `bodySpec(kind)` остаётся fallback'ом для headless-тестов.

## Машина состояний пропов (этап 2, PR 2 — 2026-12-24)

`CutTopM` (высота культи после разреза; null — тайл не режется) и `CutHp`
(Hp культи; null — половина Hp) — поля карточки. Триггер разреза — ДОБОЙ
УРОНОМ (решение юзера): ЦЕЛЫЙ (Hp>0) → добой → РАЗРЕЗАН (культя: низкое
укрытие — LOS видит поверх, встать в лазательном домене ходьбы 1.85; Push/
Relocate запрещены; тело пропа исчезает, ВЕРХНЯЯ половина улетает
обломками через факт `CutFact` → bridge → ui → view3d `_spawnCutDebris`,
силуэт статики по CutTopM) → добой культи → РАЗРУШЕН (клетка очищена).
Бочка не режется — взрывается (`Explodes`). Данные v1: CRATE 0.4/15,
LOW_WALL 0.65/25, LOW_WALL_TALL 0.9/30.

## Намеренно НЕ в этом PR (фаза 2)

- `PlatformSurface.SurfaceM` — формулы (crate: `0.05 + TopM*0.9 + bevel`).
  Перенос = вычислить значение в карточке один раз при старте (данные
  несут результат, формула живёт в комментарии Config). Риск: golden-тесты
  высот крыш в двух языках — отдельный PR.
- `World.CanClimb` — пороги уже данные (topM), ветка Destructible — фаза 2.
- `props.js MOVABLE_PROP_IDS` и `config.js TILES` как runtime-источник:
  рантайм постепенно переходит на мету снапшота (как убитый двойник Surface
  в #240); config.js остаётся для headless-тестов до этапа B.

## Правило добавления сущности (после этого PR)

1. Запись в `Config.TILES` (C#) со всеми полями карточки — это ЕДИНСТВЕННОЕ
   ядро-изменение.
2. Опционально: фабрика модели в `view3d` (если нужен новый визуал) + строка
   `Model` в карточке.
3. Опционально: золотые значения карточки в тест карточек (не в 10 файлах
   по имени сущности).

## Тест-политика

- Тесты на носители (zone/footprint/debris/body) — на ФОРМЫ (circle/roundRect
  с числами), не на имена сущностей.
- Один тест «новая карточка»: регистрация TestTile с заполненной карточкой →
  все носители работают без единой правки кода.

## Фаза B «Единый рантайм-источник» — механизм согласования C#↔JS (PR-A)

Формула: **рантайм-источник один на сторону; второе представление — только
тест или генерация.** C#-рантайм читает карточки (`Config.TILES/SPELLS/
ELEMENTS`), JS-рантайм — мету снапшота (`mirror.tiles` и т.п.).

### Слои механизма

1. **Обобщённый маппинг** — `DivOS.Web/Interop/MetaBuilder.cs`: белый список
   имён ПОЛЕЙ ядра (`TileFields/SpellFields/ElementFields/TileBodyFields`),
   чтение `GetField` (карточки — публичные поля), запись `GetProperty` (DTO).
   Поле в белом списке без одноимённого свойства DTO = ломающаяся ошибка.
   Ручной перенос полей в `Game.razor:BuildMeta` удалён.
2. **Классификация полей** — `MetaGoldenTests.Every_Core_Field_Is_Classified`:
   каждое публичное поле карточки обязано быть в белом списке (поедет в JS)
   или в denylist (останется в ядре: правила, не рендер — `SpellDeny`).
   Новое поле без классификации = красный CI.
3. **Golden-фикстура** — `test/fixtures/golden-meta.json`, коммитится.
   `MetaGoldenTests.Golden_Fixture_Matches_Core_Meta` сериализует MetaDto
   (camelCase) и сверяет семантически (deep-diff путями в аннотации CI);
   `test/meta_parity.test.mjs` сверяет ту же фикстуру с `js/config.js`
   ПО КАЖДОМУ ПОЛЮ (числа 1e-9; null ≡ undefined). Дрейф с любой стороны
   краснеет независимо.
4. **Fallback-копия генерируется** — `js/config.js` создаёт `tools/gen-config.mjs`
   из `test/fixtures/golden-meta.json` + UI-таблицы
   (`WEATHER`, `CLASSES`, `CREATURES`, `STARTER_MAP`, `SLAM`); руками не правят.
   Актуальность проверяет `node tools/gen-config.mjs --check` и
   `test/config_generated.test.mjs`. Путь изменения: `Config.cs` → golden-дифф →
   фикстура → `node tools/gen-config.mjs`.

### Поток при изменении карточки

- Новое поле ЯДРА: классифицировать в MetaBuilder (белый список или Deny с
  комментарием) → добавить одноимённое свойство в DTO → golden-тест падает с
  путями диффа → обновить фикстуру ОСОЗНАННО → `node tools/gen-config.mjs`
  (и `--check`). Забыл шаг — красный CI, а не тишина.
- Изменение ЗНАЧЕНИЯ: править только карточку ядра → обновить фикстуру (по
  golden-диффу) → `node tools/gen-config.mjs` (config.js перегенерируется).

### Остатки (PR-B/C/D — не сделано)

- ~~`Surface.SurfaceM` (if-ы CRATE/BARREL/CRYSTAL/STONE)~~ — **сделано в PR-B**:
  `TileDef.PlatformM` (формула вычислена при регистрации, комментарий у
  карточки в Config.cs), носитель `PlatformSurface.SurfaceM` и JS
  `platformSurfaceM` — только generic-цепочка (platformM → standM → topM>0 → пол).
- ~~`World.cs` drought: список топлива~~ — **сделано в PR-B**: признак
  карточки `Fuel` (OIL/BUSH); лужа нефти осталась по `Field?.El == "oil"`
  (поле — не тайл). Возгорание ломает `Destructible`-топливо.
- ~~`props.js MOVABLE_PROP_IDS`~~ — **сделано в PR-B**: `isMovableProp` =
  `cell.tile?.movable === true` (мета ядра).
- ОСТАЁТСЯ: `props.js SCENE_OBJECT_IDS` (bush/crate/barrel/crystal) — замена
  на `model != ''` меняет поведение lowWall (его модель есть, а декорации
  нет) — нужно отдельное решение карточки `SceneObject` или явный deny.
- ~~Таяние лёд→вода по имени ICE~~ — **сделано (PR MeltTo)**: `TileDef.MeltTo`
  (ключ TILES; ICE → "WATER"), `World.TryMelt` в `PropagateFields` (огонь на
  клетке, лава на клетке и у соседа). Инвариант `Meltable ⇔ MeltTo != null`
  (`MeltToCardTests`). В мету НЕ едет (`MetaBuilder.TileDeny`) — правило ядра.
- ОСТАЁТСЯ: вода→лужа/пар и «не жидкость/мост» авторельефа (`World.cs` ctor) —
  правила пар сущностей с именами; квалифицировать при следующем контентном PR.
- **PR-C (C1, сделано)**: config.js демотнут — шапка «headless-фикстура +
  явный фолбэк»; `test/import_lint.test.mjs` закрыл allowlist (файл → точное
  множество имён, двусторонняя проверка: новый импорт ИЛИ удаление легитимного
  = красный). Мета-first с помеченным fallback: ui.js (elementSpec),
  view3d.js (`_elementSpec` через `world.meta`), liquidMesh.js (вид жидкости
  = `tile.element` карточки, импорт TILES удалён). `Element.Name` перенесён
  из Deny в белый список (рендер-текст float-логов).
- **PR-D (сделано)**: COMBOS и STATUSES — правила, но их параметры едут в
  мету целиком (`MetaDto.Combos/Statuses`, белый список ComboFields/
  StatusFields): C#-ядро исполняет правила, JS-ядро headless — те же числа
  из parity-фикстуры. Классификация Combo/ComboDmg/StatusDef — в
  MetaGoldenTests. Нормализация ключа (`comboKey` ↔ `ComboKey`) — parity
  тест 7. Значения совпали сразу (11 комбо, 5 статусов).
- Граница «рендер-соль» (осознанно НЕ в мете): `WEATHER.icon/desc` и
  `WindDir.Arrow` — тексты/иконки/стрелки UI, живущие в JS локально.
  ПРАВИЛА погоды — в ядре (C# TickWeather); JS-ядро standalone не
  дублирует их носителем рендера. Ключ словаря `Element.Id` — тоже не
  данные (ключ). Если когда-нибудь понадобятся мете — по тем же правилам:
  классификация → DTO → фиксстура → parity.
- **C2 (сделано)**: приёмка выполнена МЕХАНИЧЕСКИ —
  `test/c2_meta_only.test.mjs`: config.js подменён записывающими заглушками
  (test/c2_stub_hook.mjs) и живой граф (view3d/props/propFootprint/debris/
  liquidMesh/world-носители) прогоняет живые потоки (палитра слэбов, объекты,
  полоски HP, жидкости, носители ховера) на мете из golden-meta.json —
  **НОЛЬ касаний config.js**; фолбэк-режим (меты нет) — касания есть (фолбэк
  жив). Для этого довнесены: признак карточки `SceneObject` (bush/crate/
  barrel/crystal; props.SCENE_OBJECT_IDS удалён), ленивый TILE_ID в
  propFootprint (fallback-only), палитра пола/камня view3d — из меты
  (`_metaTile`/`_floorColor`/`_stoneColor`), жидкости в _cellSig — по
  `tile.element`, идентичности FLOOR/BRIDGE/STONE — CORE-канонические id.
  Standalone-пути World (load/погода/разрушение) осознанно оставлены на
  config (live их не исполняет — bridge мутирует ShadowWorld напрямую).
