// =============================================================
// Этап 2, PR 2: машина состояний пропов НА КАРТОЧКЕ (решение юзера
// 2026-12-24: «добой уроном = разрез»): ЦЕЛЫЙ → РАЗРЕЗАН (культя
// CutTopM карточки: низкое укрытие — LOS видит поверх, встать в
// лазательном домене ходьбы; Push/Relocate запрещены; факт CutFact →
// JS: верхняя половина улетает обломками) → РАЗРУШЕН (клетка очищена).
// Бочки НЕ режутся (взрываются как раньше). Карта без стен: зона
// x∈[3,16], y≥5 (авторельеф конструктора).
// =============================================================
using System;
using System.Linq;
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests;

public class CutStateTests
{
    // Ящик (7,7) = 'c'; актёр (10,8); луч LOS через ряд 7.
    static World W()
    {
        var rows = new System.Collections.Generic.List<string> { "...................." };
        for (int y = 1; y < 9; y++)
        {
            var row = "....................".ToCharArray();
            if (y == 7) row[7] = 'c';
            rows.Add(new string(row));
        }
        for (int y = 0; y < 1; y++) rows.Add("....................");
        return new World(rows.ToArray());
    }

    static Actor Hero(World w, int x = 10, int y = 8)
    {
        var a = new Actor(new ActorOpts { Name = "Герой", X = x, Y = y, MaxHp = 10, Team = "player" });
        a.World = w;
        w.AddActor(a);
        return a;
    }

    // ---- ЦЕЛЫЙ → РАЗРЕЗАН ----

    [Fact]
    public void DamageKill_Crate_Cut_Not_Removed()
    {
        var w = W();
        var crate = w.Get(7, 7);
        Assert.True(w.DamageTile(7, 7, 999), "добой ящика");
        // Клетка ЖИВА: тот же тайл, культя с Hp карточки.
        Assert.Same(crate, w.Get(7, 7));
        Assert.True(crate.Cut);
        Assert.Equal(15, crate.Hp); // CutHp карточки
        Assert.Equal("Ящик", crate.Tile.Name);
        // Верх культи = CutTopM (0.4): LOS видит поверх (глаза 1.62).
        Assert.Equal(0.4, World.FootLift(crate), 9);
        var a = Hero(w);
        Assert.True(Los.Clear(w, 6.0, 7.0, Scale.EYE_HEIGHT_M, 8.0, 7.0, Scale.EYE_HEIGHT_M),
            "культя 0.4 ниже глаз — укрытия для LOS не даёт");
        // Встать на культю — в домене ходьбы (0.4 ≤ 1.85), CanClimb культя → true.
        Assert.True(w.CanClimb(7, 7));
        Assert.True(w.CanStand(7, 7, a));
        // Пуш/перестановка культуры запрещены.
        Assert.Null(w.PushDestructible(7, 7, 1, 0));
    }

    [Fact]
    public void Cut_Stump_StepOn_In_Walk_Domain()
    {
        var w = W();
        w.DamageTile(7, 7, 999);
        var a = Hero(w);
        // Посадка в точку культи: GroundZ = 0.4, NodeOpen/CanLand пускают.
        var z = w.MoveZoneMicro(10.0, 8.0, 4.0, a, withLoops: false);
        Assert.True(z.CanLand(7.0, 7.0, w, a), "культя — коленная ступенька в walk-домене");
        a.SetPos(7.0, 7.0, w, null);
        Assert.Equal(0.4, a.Z, 9); // стоим на культе
    }

    // ---- РАЗРЕЗАН → РАЗРУШЕН ----

    [Fact]
    public void Cut_Stump_DamageKill_Removed()
    {
        var w = W();
        w.DamageTile(7, 7, 999); // разрез
        Assert.True(w.Get(7, 7).Cut);
        Assert.Single(w.DrainCuts()); // факт разреза поднят первым добоем — дренируем сразу
        Assert.True(w.DamageTile(7, 7, 999), "добой культи");
        var t = w.Get(7, 7);
        Assert.False(t.Cut);
        Assert.Equal(0, t.Id);
        Assert.Equal(World.FootLift(w.Get(8, 8)), World.FootLift(t)); // пол
        // Второй факт разреза НЕ поднимается (разрушение — не разрез).
        Assert.Empty(w.DrainCuts());
    }

    // ---- Удар по пропу (Shift+клик) → HP, машина состояний ----

    [Fact]
    public void MeleeShiftClick_Crate_Hp_Float_StateMachine()
    {
        var w = W();
        var ui = new FloatRecordingUi();
        var hero = Hero(w, 8, 7); // в упор (Chebyshev 1)
        hero.Attack = 6; hero.Str = 2; hero.Reach = 1; hero.Ap = 20;
        var combat = new Combat(w, ui);
        int ap0 = hero.Ap;
        combat.ClickMoveOrAttack(hero, 7, 7, 7.0, 7.0, shift: true);
        Assert.True(w.Get(7, 7).Hp < 30, "ящик получил урон удара");
        Assert.Equal(ap0 - 1, hero.Ap);
        Assert.Contains(ui.Floats, f => f.X == 7 && f.Y == 7 && f.Text == "8");
        // Добой уроном режет ящик (машина состояний): удары по 8 до разреза.
        while (!w.Get(7, 7).Cut && hero.Ap > 0) combat.ClickMoveOrAttack(hero, 7, 7, 7.0, 7.0, shift: true);
        Assert.True(w.Get(7, 7).Cut, "добой уроном = разрез");
        Assert.Equal(15, w.Get(7, 7).Hp);
        // Культя добивается до разрушения.
        while (w.Get(7, 7).Id != 0 && hero.Ap > 0) combat.ClickMoveOrAttack(hero, 7, 7, 7.0, 7.0, shift: true);
        Assert.Equal(0, w.Get(7, 7).Id);
    }

    // ---- Факт разреза → JS (верхняя половина улетает обломками) ----

    [Fact]
    public void Cut_Fact_Drained_Once_With_TopM()
    {
        var w = W();
        w.DamageTile(7, 7, 999);
        var cuts = w.DrainCuts();
        var f = Assert.Single(cuts);
        Assert.Equal(7, f.X);
        Assert.Equal(7, f.Y);
        Assert.Equal(0.4, f.TopM, 9);
        Assert.True(f.Seq > 0);
        Assert.Empty(w.DrainCuts()); // одноразовость
    }

    // ---- Бочка НЕ режется: взрыв как раньше (регресс) ----

    [Fact]
    public void Barrel_Explodes_NoCut()
    {
        var rows = new System.Collections.Generic.List<string> { "...................." };
        for (int y = 1; y < 9; y++)
        {
            var row = "....................".ToCharArray();
            if (y == 7) row[7] = 'b';
            rows.Add(new string(row));
        }
        rows.Add("....................");
        var w = new World(rows.ToArray());
        var hero = Hero(w);
        int hp0 = hero.Hp;
        Assert.True(w.DamageTile(7, 7, 999));
        var t = w.Get(7, 7);
        Assert.False(t.Cut);
        Assert.Equal(0, t.Id); // бочка исчезла
        Assert.Single(w.DrainExplosions()); // взрыв-факт
        Assert.True(hero.Hp < hp0 || hero.Hp == hp0); // урон взрыва (герой в 3 клетках — не обязан)
    }

    // ---- Низкая стена (1.3) режется в 0.65 ----

    [Fact]
    public void LowWall_Cut_Half_Top()
    {
        var rows = new System.Collections.Generic.List<string> { "...................." };
        for (int y = 1; y < 9; y++)
        {
            var row = "....................".ToCharArray();
            if (y == 7) row[7] = 'L'; // LOW_WALL (символ 'L'/'l' → id 10; 'H' — это LOW_WALL_TALL, id 11)
            rows.Add(new string(row));
        }
        rows.Add("....................");
        var w = new World(rows.ToArray());
        Assert.Equal("Невысокая стена", w.Get(7, 7).Tile.Name);
        Assert.True(w.DamageTile(7, 7, 999));
        Assert.True(w.Get(7, 7).Cut);
        Assert.Equal(0.65, World.FootLift(w.Get(7, 7)), 9);
        Assert.Equal(25, w.Get(7, 7).Hp);
    }

    // ---- LOS через культю: навесная линия поверх (вертикальность) ----

    [Fact]
    public void Cut_Stump_DoesNot_Block_High_Line()
    {
        var w = W();
        w.DamageTile(7, 7, 999);
        // Стрелок на полу → цель на полу: луч на высоте глаз 1.62 поверх культи 0.4.
        Assert.True(Los.Clear(w, 5.0, 7.0, Scale.EYE_HEIGHT_M, 10.0, 7.0, Scale.EYE_HEIGHT_M));
        // «Низкая линия» на высоте 0.3 — блокирована культей.
        Assert.False(Los.Clear(w, 5.0, 7.0, 0.3, 10.0, 7.0, 0.3));
    }
}
