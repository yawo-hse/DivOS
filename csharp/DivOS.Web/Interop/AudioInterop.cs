// =============================================================
// DivOS.Web — мост IAudio → JS. Звук играет существующий
// js/sound.js (Web Audio + mp3-озвучка мастера), C# только
// передаёт события.
// =============================================================

using DivOS.Core;
using Microsoft.JSInterop;

namespace DivOS.Web
{

public sealed class AudioInterop : IAudio
{
    readonly IJSObjectReference _bridge;

    public AudioInterop(IJSObjectReference bridge)
    {
        _bridge = bridge;
    }

    public void Sfx(string name) => Fire("sfx", name);

    public void SpellSfx(Spell spell)
    {
        if (spell == null) return;
        Fire("spellSfx", spell.Id, spell.Element);
    }

    public void Voice(string name) => Fire("voice", name);

    public void PlayMaster(string voiceKey) => Fire("playMaster", voiceKey);

    async void Fire(string method, params object[] args)
    {
        try
        {
            await _bridge.InvokeVoidAsync(method, args);
        }
        catch (JSException)
        {
            // Ошибка доставки в JS не должна ронять игровой цикл.
        }
        catch (ObjectDisposedException)
        {
            // Страница закрывается.
        }
    }
}
}
