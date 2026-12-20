using System.Runtime.CompilerServices;

namespace TsClr.Runtime.Async;

/// <summary>
/// Waits for the body of a loop that the compiler made a function of its own, so that closures in it keep the variables
/// of their iteration. JavaScript has no await between the body and the loop, so the loop goes on in the same tick.
/// </summary>
public sealed class LoopBodyAwaiter(JSPromise body) : ICriticalNotifyCompletion
{
    public void OnCompleted(Action continuation) => body.OnSettledAtOnce(continuation);
    public void UnsafeOnCompleted(Action continuation) => body.OnSettledAtOnce(continuation);
}
