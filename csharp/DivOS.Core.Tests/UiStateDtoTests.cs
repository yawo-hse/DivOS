// Снимок UI: поля DTO не должны пропадать при новых режимах (прыжок и т.д.).
using System.Text.Json;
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
}