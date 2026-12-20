using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Operations;

/// <summary>
/// Internal exception used to implement generator return() — thrown from the yield
/// function when the generator is being closed, so the body unwinds and any
/// cleanup code (e.g. IteratorClose in destructuring) runs normally.
/// </summary>
internal class GeneratorReturnException : Exception
{
    public JSValue ReturnValue { get; }
    public GeneratorReturnException(JSValue value) : base("generator return") => ReturnValue = value;
}

/// <summary>
/// Generator support: provides a JSObject that implements the iterator protocol.
/// Uses thread-based coroutines to lazily execute the generator body.
/// The body only runs when .next() is called, pausing at each yield.
/// </summary>
public static class GeneratorHelpers
{
    /// <summary>
    /// Create an iterator object from a list of yielded values (eager mode — legacy).
    /// </summary>
    public static JSValue CreateIterator(JSValue yieldedValues)
    {
        var realm = Environment.Realm.Current;
        var arr = yieldedValues.AsArray();
        var index = 0;

        var iterator = realm.CreateObject();
        iterator.DefineMethod("next", (_, __) =>
        {
            var result = realm.CreateObject();
            if (arr != null && index < arr.ArrayLength)
            {
                result.TsClrSet("value", arr.GetIndex(index++));
                result.TsClrSet("done", JSValue.False);
            }
            else
            {
                result.TsClrSet("value", JSValue.Undefined);
                result.TsClrSet("done", JSValue.True);
            }
            return result;
        });

        // Also make it iterable (for for-of support) via Symbol.iterator
        var selfFn = new JSNativeFunction((thisArg, __) => thisArg, "[Symbol.iterator]");
        iterator.TsClrSet(JSValue.FromSymbol(JSSymbol.Iterator), JSValue.FromObject(selfFn));

        return iterator;
    }

    /// <summary>
    /// Create a lazy iterator from a generator body function.
    /// The body function receives a $yield callback. Execution is paused at each
    /// yield point and resumed on the next .next() call using thread synchronization.
    /// </summary>
    public static JSValue CreateLazyIterator(JSValue bodyFn, JSValue thisArg, JSValue genArgs)
    {
        var realm = Environment.Realm.Current;
        var iterator = realm.CreateObject();

        // Synchronization: bodyReady = body can run, nextReady = .next() can return
        var bodyReady = new SemaphoreSlim(0, 1);
        var nextReady = new SemaphoreSlim(0, 1);

        var yieldedValue = JSValue.Undefined;
        var done = false;
        var started = false;
        var nextValue = JSValue.Undefined; // Value passed to .next(value)

        var isReturnValue = false;
        // When return() is called, this is set so the yield function throws GeneratorReturnException
        var returnRequested = false;
        var returnRequestValue = JSValue.Undefined;
        Exception? bodyException = null;

        // The yield function: called from the body to yield a value
        // Second arg (if truthy) marks this as a return value (done: true)
        var yieldFn = new JSNativeFunction((_, args) =>
        {
            yieldedValue = args.Length > 0 ? args[0] : JSValue.Undefined;
            isReturnValue = args.Length > 1 && args[1].ToBoolean();
            nextReady.Release();    // Signal that a value is ready
            if (!isReturnValue) bodyReady.Wait(); // Wait for next .next() call (unless returning)
            // If return() was called while we were suspended, throw to unwind the body
            if (returnRequested)
            {
                throw new GeneratorReturnException(returnRequestValue);
            }
            // Return the value passed to .next(value) — this becomes the result of 'yield'
            return nextValue;
        }, "$yield");

        void StartBody()
        {
            // Capture the current closure environment so the generator
            // body thread can access the same closures
            var capturedEnv = ClosureEnv.Current;

            ThreadPool.QueueUserWorkItem(_ =>
            {
                // Restore closure environment on this thread
                var ownEnv = ClosureEnv.Current;
                ClosureEnv.Current = capturedEnv;
                try
                {
                    bodyReady.Wait(); // Wait for first .next()
                    bodyFn.Call(thisArg, [JSValue.FromObject(yieldFn), genArgs]);
                }
                catch (GeneratorReturnException)
                {
                    // Normal generator return — body unwound successfully
                }
                catch (Exception ex)
                {
                    // Store the exception so .next()/.return() can re-throw it
                    bodyException = ex;
                }
                finally
                {
                    ClosureEnv.Current = ownEnv;
                    if (!isReturnValue) {
                        // Only signal if not already signaled by a return-yield
                        done = true;
                        nextReady.Release();
                    }
                }
            });
            started = true;
        }

        iterator.DefineMethod("next", (_, args) =>
        {
            var result = realm.CreateObject();
            if (done)
            {
                result.TsClrSet("value", JSValue.Undefined);
                result.TsClrSet("done", JSValue.True);
                return result;
            }

            // Store the value passed to .next(value) so the yield function can return it
            nextValue = args.Length > 0 ? args[0] : JSValue.Undefined;

            if (!started) StartBody();

            bodyReady.Release();    // Resume or start the body
            nextReady.Wait();       // Wait for yield or completion

            // If the body threw an exception, re-throw it from .next()
            if (bodyException != null)
            {
                done = true;
                var ex = bodyException;
                bodyException = null;
                System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(ex).Throw();
            }

            if (done || isReturnValue)
            {
                done = true;
                result.TsClrSet("value", isReturnValue ? yieldedValue : JSValue.Undefined);
                result.TsClrSet("done", JSValue.True);
                isReturnValue = false;
            }
            else
            {
                result.TsClrSet("value", yieldedValue);
                result.TsClrSet("done", JSValue.False);
            }
            return result;
        });

        iterator.DefineMethod("return", (_, args) =>
        {
            var returnValue = args.Length > 0 ? args[0] : JSValue.Undefined;

            if (done || !started)
            {
                // Generator already completed or never started — just return
                done = true;
                var r = realm.CreateObject();
                r.TsClrSet("value", returnValue);
                r.TsClrSet("done", JSValue.True);
                return r;
            }

            // Generator is suspended at a yield — signal it to throw
            // GeneratorReturnException so the body unwinds. Any cleanup code
            // (e.g. IteratorClose in destructuring) will run during unwinding.
            returnRequested = true;
            returnRequestValue = returnValue;
            try { bodyReady.Release(); } catch { }
            nextReady.Wait(); // Wait for body to complete

            // If the body threw a real exception during cleanup (not GeneratorReturnException),
            // propagate it. GeneratorReturnException is caught in the body thread.
            if (bodyException != null)
            {
                done = true;
                var ex = bodyException;
                bodyException = null;
                System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(ex).Throw();
            }

            var result = realm.CreateObject();
            result.TsClrSet("value", returnValue);
            result.TsClrSet("done", JSValue.True);
            return result;
        });

        // Make it iterable via Symbol.iterator
        var selfFn = new JSNativeFunction((self, __) => self, "[Symbol.iterator]");
        iterator.TsClrSet(JSValue.FromSymbol(JSSymbol.Iterator), JSValue.FromObject(selfFn));

        return iterator;
    }

    /// <summary>
    /// Delegate yield: iterate over an iterable and yield each value.
    /// Implements yield* semantics for eager generators.
    /// </summary>
    public static JSValue YieldDelegate(JSValue yieldFn, JSValue iterable)
    {
        if (yieldFn.AsFunction() is { } fn)
        {
            // Try to get Symbol.iterator or use .next() directly
            var iterKey = JSSymbol.Iterator.PropertyKey;
            var iteratorFn = iterable.TsClrGet(iterKey);
            JSValue iterator;
            if (iteratorFn.IsCallable)
            {
                iterator = iteratorFn.Call(iterable);
            }
            else if (iterable.TsClrGet("next").IsCallable)
            {
                iterator = iterable;
            }
            else
            {
                // Try array-like iteration
                var len = iterable.TsClrGet("length");
                if (len.Type == JSType.Number)
                {
                    var length = (int)len.ToNumber();
                    for (var i = 0; i < length; i++)
                    {
                        fn.Call(JSValue.Undefined, iterable.TsClrGet(JSValue.FromDouble(i)));
                    }
                    return JSValue.Undefined;
                }
                return JSValue.Undefined;
            }

            // Iterate the iterator
            var nextFn = iterator.TsClrGet("next");
            if (!nextFn.IsCallable) return JSValue.Undefined;

            while (true)
            {
                var result = nextFn.Call(iterator);
                var done = result.TsClrGet("done");
                if (done.ToBoolean()) break;
                var value = result.TsClrGet("value");
                fn.Call(JSValue.Undefined, value);
            }
        }
        return JSValue.Undefined;
    }

    /// <summary>
    /// Create a yield function that pushes values into a collector array.
    /// </summary>
    public static JSValue CreateYieldFunction(JSValue collector)
    {
        if (collector.AsArray() is { } arr)
        {
            return new JSNativeFunction((_, args) =>
            {
                var value = args.Length > 0 ? args[0] : JSValue.Undefined;
                arr.Push(value);
                return JSValue.Undefined;
            }, "$yield");
        }
        return JSValue.Undefined;
    }
}
