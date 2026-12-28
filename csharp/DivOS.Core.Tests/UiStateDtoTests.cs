// Снимок UI: поля DTO не должны пропадать при новых режимах (прыжок и т.д.).
using System.Text.Json;
using DivOS.Core;
using DivOS.Web;
using Xunit;

namespace DivOS.Core.Tests;

public class UiStateDtoTests
{
    static readonly JsonSerializerOptions CamelJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    [Fact]
    public void GameStateDto_Serializes_JumpMode_For_Blazor_Bridge()
    {
        var dto = new GameStateDto { JumpMode = true, CanMove = true, HeroId = 1 };
        var json = JsonSerializer.Serialize(dto, CamelJson);
        Assert.Contains("jumpMode", json, StringComparison.Ordinal);
        var back = JsonSerializer.Deserialize<GameStateDto>(json, CamelJson);
        Assert.NotNull(back);
        Assert.True(back!.JumpMode);
    }

    [Fact]
    public void BuildState_Populates_MoveZoneLandingPads_When_Combat_JumpMode()
    {
        var game = TestGame.NewGame();
        game.StartGame("warrior", new GameOptions());
        game.Hero.SetPos(2.0, 2.0, game.World, null); // пол рядом с ящиком (3,2)
        game.Combat.SelectJump();
        var state = new UiInterop(new NoopJsObject(), () => game).BuildState(game);

        Assert.True(state.JumpMode);
        Assert.Contains(state.MoveJumpCells, c => c.X == 3 && c.Y == 2);
        var pad = Assert.Single(state.MoveZoneLandingPads, p => p.X == 3 && p.Y == 2);
        Assert.Equal("roundRect", pad.Kind);
        Assert.Equal(0.43, pad.HalfW, 6);
        Assert.Equal(0.43, pad.HalfH, 6);
        Assert.Equal(0.05, pad.CornerR, 6);
    }

    [Fact]
    public void BuildState_Populates_MoveZoneLandingPads_When_Peaceful_JumpMode()
    {
        var game = TestGame.NewGame();
        game.StartGame("warrior", new GameOptions(), "hills");
        game.Hero.SetPos(5.0, 2.0, game.World, null); // пол рядом с ящиком (6,2)
        game.ToggleJump();
        var state = new UiInterop(new NoopJsObject(), () => game).BuildState(game);

        Assert.True(game.Peaceful);
        Assert.True(state.JumpMode);
        Assert.Contains(state.MoveJumpCells, c => c.X == 6 && c.Y == 2);
        var pad = Assert.Single(state.MoveZoneLandingPads, p => p.X == 6 && p.Y == 2);
        Assert.Equal("roundRect", pad.Kind);
        Assert.Equal(0.43, pad.HalfW, 6);
    }
}