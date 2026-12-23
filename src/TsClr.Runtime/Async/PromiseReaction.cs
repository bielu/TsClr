using System.Collections.Immutable;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Async;

/// <summary>Work for the microtask queue that is an object of its own, so that queuing it makes no delegate</summary>
internal abstract class MicrotaskJob
{
    public abstract void Run();
}

/// <summary>
/// What a promise does when it settles, one object for each then() or await: a closure, a delegate for it and a list for one
/// reaction were several objects each time.
/// </summary>
internal abstract class PromiseReaction(ImmutableDictionary<object, object> context) : MicrotaskJob
{
    /// <summary>The values of AsyncLocalStorage of the moment it was registered, in which it runs</summary>
    protected ImmutableDictionary<object, object> Context { get; } = context;

    /// <summary>Queues it as a microtask; without an event loop it runs at once</summary>
    public void Schedule()
    {
        if (EventLoop.Current is { } loop) loop.EnqueueMicrotask(this, Context);
        else AsyncContext.Run(Run, Context);
    }
}

/// <summary>promise.then(onFulfilled, onRejected): calls the handler for how the promise settled and settles the promise then() returned</summary>
internal sealed class ThenReaction(JSPromise source, JSValue? onFulfilled, JSValue? onRejected, JSPromise next, ImmutableDictionary<object, object> context)
    : PromiseReaction(context)
{
    public override void Run()
    {
        try
        {
            var value = source.ResultValue ?? JSValue.Undefined;
            if (source.State == JSPromise.PromiseState.Fulfilled)
            {
                if (onFulfilled is { IsCallable: true }) next.Resolve(onFulfilled.Value.Call(JSValue.Undefined, [value]));
                else next.Resolve(value);
            }
            else if (source.State == JSPromise.PromiseState.Rejected)
            {
                if (onRejected is { IsCallable: true }) next.Resolve(onRejected.Value.Call(JSValue.Undefined, [value]));
                else next.Reject(value);
            }
        }
        catch (JSException ex)
        {
            next.Reject(ex.ErrorValue);
        }
    }
}

/// <summary>
/// A promise resolved with another promise of Promise itself follows it (§27.2.2.2): one tick later it registers a reaction on
/// the other, which settles the first the way the other settled. What the spec does with resolving functions and a then() whose
/// promise nobody sees, without either.
/// </summary>
internal sealed class FollowJob(JSPromise followed, JSPromise follower) : MicrotaskJob
{
    public override void Run() => followed.AddFollower(follower);
}

/// <summary>Settles the follower the way the followed promise settled</summary>
internal sealed class FollowReaction(JSPromise followed, JSPromise follower, ImmutableDictionary<object, object> context) : PromiseReaction(context)
{
    public override void Run()
    {
        var value = followed.ResultValue ?? JSValue.Undefined;
        if (followed.State == JSPromise.PromiseState.Fulfilled) follower.Resolve(value);
        else if (followed.State == JSPromise.PromiseState.Rejected) follower.Reject(value);
    }
}

/// <summary>await of a compiled async function: resumes it</summary>
internal sealed class AwaitReaction(Action continuation, ImmutableDictionary<object, object> context) : PromiseReaction(context)
{
    public override void Run() => continuation();
}
