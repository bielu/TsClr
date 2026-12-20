using System.Runtime.CompilerServices;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// What the running call knows about itself, one per thread. The fields are together in an object because reading a
/// thread-static field costs more than the rest of a call does.
/// </summary>
internal sealed class CallState
{
    [ThreadStatic] private static CallState? _current;

    public static CallState Current
    {
        [MethodImpl(MethodImplOptions.AggressiveInlining)]
        get => _current ?? Create();
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static CallState Create() => _current = new CallState();

    /// <summary>How deep calls are nested</summary>
    public int Depth;

    /// <summary>The function that runs, for arguments.callee</summary>
    public JSFunction? Callee;

    /// <summary>The constructor function when called with new, undefined otherwise</summary>
    public JSValue NewTarget;

    /// <summary>The captured variables of the function that runs; those of its caller when it has none</summary>
    public ClosureEnv? Env;

}
