using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests;

public class AnimImpulseTests
{
    [Theory]
    [InlineData(1, 1.0)]
    [InlineData(1.0, 1.0)]
    [InlineData(0.0, 0.0)]
    public void ReadDouble_accepts_numeric_boxed_values(object stored, double expected)
    {
        var anim = new Dictionary<string, object> { ["act"] = stored };
        Assert.Equal(expected, AnimImpulse.ReadDouble(anim, "act"), 3);
    }

    [Fact]
    public void ReadDouble_matches_combat_attack_impulse()
    {
        var anim = new Dictionary<string, object>();
        anim["act"] = 1;
        Assert.Equal(1.0, AnimImpulse.ReadDouble(anim, "act"));
    }
}