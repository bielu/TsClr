using System.Collections.Concurrent;
using System.Diagnostics;

namespace TsClr.Runtime.Async;

/// <summary>
/// JavaScript-style event loop for TsClr.
/// Provides microtask queue (Promise.then, queueMicrotask) and
/// macrotask queue (setTimeout, setInterval).
///
/// Runs on a single thread with a custom SynchronizationContext that
/// routes .NET Task continuations into the microtask queue — matching
/// JS semantics where Promise callbacks run before the next macrotask.
///
/// Spec reference: 09-async-concurrency.md
/// </summary>
public class EventLoop
{
    /// <summary>A callback and the values of AsyncLocalStorage it runs with</summary>
    /// <summary>A callback, or in its stead a job that is an object of its own and needs no delegate (a reaction of a promise)</summary>
    private readonly record struct Microtask(Action? Callback, MicrotaskJob? Job, System.Collections.Immutable.ImmutableDictionary<object, object> Context);

    /// <summary>Microtasks queued on the thread of the loop, nearly all of them: a plain queue, without the atomic operations of the other</summary>
    private readonly Queue<Microtask> _localMicrotasks = new();
    /// <summary>Microtasks queued from other threads</summary>
    private readonly ConcurrentQueue<Microtask> _microtasks = new();

    private void Enqueue(Microtask task)
    {
        if (_current == this)
        {
            _localMicrotasks.Enqueue(task);
            return;
        }
        _microtasks.Enqueue(task);
        Wake?.Invoke();
    }

    /// <summary>
    /// The next microtask in the order they were queued: what came from outside the thread of the loop (before it ran, from a
    /// nested loop, from another thread) is moved behind the local ones queued so far, so that nothing queued later overtakes it
    /// </summary>
    private bool TryDequeueMicrotask(out Microtask task)
    {
        while (!_microtasks.IsEmpty && _microtasks.TryDequeue(out var outside)) _localMicrotasks.Enqueue(outside);
        return _localMicrotasks.TryDequeue(out task);
    }

    private bool NoMicrotasks => _localMicrotasks.Count == 0 && _microtasks.IsEmpty;
    private readonly PriorityQueue<TimerEntry, (long FireAt, long Order)> _macrotasks = new(); // timers due at the same time fire in the order they were set
    private readonly Stopwatch _clock = Stopwatch.StartNew();
    private readonly HashSet<int> _activeTimers = new();
    private readonly HashSet<int> _activeIntervals = new();
    private readonly HashSet<int> _unrefTimers = new(); // active timers that do not keep the loop alive
    private int _nextTimerId;
    private long _nextOrder;
    private bool _running;
    private int _activeHandles; // Servers, connections, etc. that keep the loop alive

    /// <summary>
    /// Increment active handle count — keeps the event loop alive.
    /// Call when a server starts listening or a long-lived connection opens.
    /// </summary>
    public void Ref() => Interlocked.Increment(ref _activeHandles);

    /// <summary>
    /// Decrement active handle count. When zero and no pending work, the loop exits.
    /// </summary>
    public void Unref() => Interlocked.Decrement(ref _activeHandles);

    [ThreadStatic]
    private static EventLoop? _current;

    /// <summary>
    /// The event loop for the current thread (set during RunUntilComplete).
    /// </summary>
    public static EventLoop? Current => _current;

    /// <summary>
    /// Set this event loop as the current one for the thread.
    /// Call this before module init so Promise.then can queue microtasks.
    /// </summary>
    public EventLoop Install()
    {
        _current = this;
        // Install SynchronizationContext early so .NET Task continuations
        // route through our microtask queue even during module init.
        SynchronizationContext.SetSynchronizationContext(
            new EventLoopSynchronizationContext(this));

        return this;
    }

    /// <summary>
    /// Enqueue a microtask (Promise.then callback, queueMicrotask).
    /// Microtasks are drained completely before any macrotask runs.
    /// </summary>
    public void EnqueueMicrotask(Action task)
    {
        Enqueue(new(task, null, AsyncContext.Current));
    }

    /// <summary>The same for a callback that was registered earlier, with the values of that moment</summary>
    internal void EnqueueMicrotask(Action task, System.Collections.Immutable.ImmutableDictionary<object, object> context)
    {
        Enqueue(new(task, null, context));
    }

    /// <summary>The same for a job that is an object of its own</summary>
    internal void EnqueueMicrotask(MicrotaskJob job, System.Collections.Immutable.ImmutableDictionary<object, object> context)
    {
        Enqueue(new(null, job, context));
    }

    /// <summary>
    /// Called when another thread queues a microtask, such as a network reply or a .NET continuation. A host that runs the loop
    /// with <see cref="PumpOnce"/> and waits for work of its own in between sets it, so that it can stop waiting.
    /// </summary>
    public Action? Wake { get; set; }

    /// <summary>Whether microtasks are queued.</summary>
    public bool HasMicrotasks => !NoMicrotasks;

    /// <summary>How long until the next timer is due: 0 if one is, null if there is none. A cleared timer may still count.</summary>
    public int? MillisecondsToNextTimer =>
        _macrotasks.TryPeek(out _, out var due) ? (int)Math.Clamp(due.FireAt - _clock.ElapsedMilliseconds, 0, int.MaxValue) : null;

    /// <summary>
    /// Schedule a macrotask after a delay (setTimeout).
    /// Returns a timer ID for clearTimeout.
    /// </summary>
    public int SetTimeout(Action callback, int delayMs, bool keepAlive = true)
    {
        var id = Interlocked.Increment(ref _nextTimerId);
        callback = AsyncContext.Bind(callback);
        var fireAt = _clock.ElapsedMilliseconds + delayMs;
        _activeTimers.Add(id);
        if (!keepAlive) _unrefTimers.Add(id);
        Schedule(new TimerEntry(id, callback, false), fireAt);
        return id;
    }

    /// <summary>
    /// Schedule a recurring macrotask (setInterval).
    /// Returns an interval ID for clearInterval.
    /// </summary>
    public int SetInterval(Action callback, int intervalMs)
    {
        var id = Interlocked.Increment(ref _nextTimerId);
        _activeIntervals.Add(id);
        callback = AsyncContext.Bind(callback);

        void Reschedule()
        {
            if (!_activeIntervals.Contains(id)) return;
            callback();
            var nextFire = _clock.ElapsedMilliseconds + intervalMs;
            Schedule(new TimerEntry(id, Reschedule, true), nextFire);
        }

        var fireAt = _clock.ElapsedMilliseconds + intervalMs;
        Schedule(new TimerEntry(id, Reschedule, true), fireAt);
        return id;
    }

    /// <summary>
    /// Cancel a setTimeout.
    /// </summary>
    public void ClearTimeout(int id)
    {
        _activeTimers.Remove(id);
        _unrefTimers.Remove(id);
    }

    private void Schedule(TimerEntry entry, long fireAt) => _macrotasks.Enqueue(entry, (fireAt, _nextOrder++));

    /// <summary>Whether something is left to wait for: cleared timers and those that do not keep the loop alive do not count</summary>
    private bool HasPendingWork => _activeHandles > 0 || _activeIntervals.Count + _activeTimers.Count > _unrefTimers.Count || !NoMicrotasks;

    /// <summary>
    /// Cancel a setInterval.
    /// </summary>
    public void ClearInterval(int id)
    {
        _activeIntervals.Remove(id);
        _unrefTimers.Remove(id);
    }

    /// <summary>Cancel a timer of either kind.</summary>
    public void Clear(int id)
    {
        ClearTimeout(id);
        ClearInterval(id);
    }

    /// <summary>Whether a timer that is still to fire keeps the loop alive</summary>
    internal bool KeepsAlive(int id) => !_unrefTimers.Contains(id);

    internal void SetKeepsAlive(int id, bool keepsAlive)
    {
        if (keepsAlive) _unrefTimers.Remove(id);
        else if (_activeTimers.Contains(id) || _activeIntervals.Contains(id)) _unrefTimers.Add(id);
    }

    /// <summary>
    /// Run the event loop until all work is complete.
    /// This is the main execution method — called by the Bootstrapper after module init.
    /// </summary>
    public void RunUntilComplete()
    {
        var previousLoop = _current;
        _current = this;
        _running = true;

        // Install our SynchronizationContext so .NET Task continuations
        // route through the microtask queue
        var previousContext = SynchronizationContext.Current;
        SynchronizationContext.SetSynchronizationContext(
            new EventLoopSynchronizationContext(this));

        try
        {
            while (_running)
            {
                // 1. Drain all microtasks
                DrainMicrotasks();
                if (UnhandledRejections.Report()) continue;

                // 2. Check for ready macrotasks
                if (!HasPendingWork) break;
                if (_macrotasks.TryPeek(out var entry, out var due))
                {
                    var fireAt = due.FireAt;
                    var now = _clock.ElapsedMilliseconds;
                    if (fireAt <= now)
                    {
                        _macrotasks.Dequeue();
                        // Skip cancelled timers
                        if (!entry.IsInterval && !_activeTimers.Contains(entry.Id)) continue;
                        if (entry.IsInterval && !_activeIntervals.Contains(entry.Id)) continue;

                        if (!entry.IsInterval) ClearTimeout(entry.Id);
                        entry.Callback();

                        // Drain microtasks generated by the macrotask
                        DrainMicrotasks();
                        continue;
                    }

                    // Wait until next timer fires (but check for new microtasks)
                    var waitMs = (int)(fireAt - now);
                    if (waitMs > 0)
                    {
                        Thread.Sleep(Math.Min(waitMs, 1));
                        continue;
                    }
                }
                else if (_activeHandles > 0)
                {
                    // No pending tasks but active handles (servers, connections) — keep alive
                    Thread.Sleep(1);
                    continue;
                }
                else
                {
                    // No macrotasks, no microtasks, no active handles — we're done
                    break;
                }
            }
        }
        finally
        {
            SynchronizationContext.SetSynchronizationContext(previousContext);
            _current = previousLoop;
        }
    }

    /// <summary>
    /// Signal the event loop to stop after current iteration.
    /// </summary>
    public void Stop() => _running = false;

    /// <summary>
    /// Drain all queued microtasks. Called internally and by AwaitSync
    /// to pump the queue when synchronously waiting for a promise.
    /// </summary>
    public void PumpMicrotasks() => DrainMicrotasks();

    /// <summary>
    /// Run one event loop tick: drain microtasks, then execute one ready macrotask
    /// and drain its microtasks. Used by AwaitSync to advance the loop
    /// when awaiting setTimeout-based promises.
    /// </summary>
    public bool PumpOnce()
    {
        DrainMicrotasks();
        if (_macrotasks.TryPeek(out var entry, out var due))
        {
            var fireAt = due.FireAt;
            var now = _clock.ElapsedMilliseconds;
            if (fireAt <= now)
            {
                _macrotasks.Dequeue();
                if (!entry.IsInterval && !_activeTimers.Contains(entry.Id)) return true;
                if (entry.IsInterval && !_activeIntervals.Contains(entry.Id)) return true;
                if (!entry.IsInterval) ClearTimeout(entry.Id);
                entry.Callback();
                DrainMicrotasks();
                return true;
            }
            return true; // macrotasks pending but not yet ready
        }
        return !NoMicrotasks; // return true if there's still work
    }

    private void DrainMicrotasks()
    {
        if (NoMicrotasks) return;
        var outside = AsyncContext.Current;
        try { RunMicrotasks(); }
        finally { AsyncContext.Current = outside; }
    }

    private void RunMicrotasks()
    {
        while (TryDequeueMicrotask(out var task))
        {
            AsyncContext.Current = task.Context;
            try
            {
                if (task.Job != null) task.Job.Run();
                else task.Callback!();
            }
            catch (Exception ex)
            {
                // Unhandled rejection — log to stderr
                Console.Error.WriteLine($"Unhandled microtask error: {ex.Message}");
                // a reflection call wraps what the compiled code threw; the wrapped exception is the one that says what happened
                for (var inner = ex.InnerException; inner != null; inner = inner.InnerException)
                {
                    Console.Error.WriteLine($"  caused by {inner.GetType().Name}: {inner.Message}");
                    Console.Error.WriteLine(inner.StackTrace);
                }
                // Invalid IL is a defect of the compiler; the frames say which compiled method it is
                if (ex is InvalidProgramException or BadImageFormatException or TypeLoadException or MissingMethodException or System.Reflection.TargetInvocationException)
                    Console.Error.WriteLine(ex.StackTrace);
            }
        }
    }

    private record TimerEntry(int Id, Action Callback, bool IsInterval);
}

/// <summary>
/// Routes .NET Task continuations to the event loop's microtask queue.
/// This ensures that `await` in C# and Promise.then in JS both
/// run their callbacks as microtasks.
/// </summary>
public class EventLoopSynchronizationContext : SynchronizationContext
{
    private readonly EventLoop _loop;

    public EventLoopSynchronizationContext(EventLoop loop) => _loop = loop;

    public override void Post(SendOrPostCallback d, object? state)
    {
        _loop.EnqueueMicrotask(() => d(state));
    }

    public override void Send(SendOrPostCallback d, object? state)
    {
        // Synchronous send — just run directly
        d(state);
    }

    public override SynchronizationContext CreateCopy() => new EventLoopSynchronizationContext(_loop);
}
