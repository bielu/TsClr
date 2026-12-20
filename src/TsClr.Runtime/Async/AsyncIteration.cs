using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Operations;

namespace TsClr.Runtime.Async;

/// <summary>What `for await` and an async yield* iterate over</summary>
public static class AsyncIteration
{
    /// <summary>The async iterator of a value, or its ordinary one with promises around the results</summary>
    public static JSValue GetAsyncIterator(JSValue iterable)
    {
        var method = iterable.TsClrGet("@@sym:" + JSSymbol.AsyncIterator.SymbolId);
        if (method.Type is JSType.Undefined or JSType.Null) return FromSync(JSRuntime.GetIterator(iterable));
        if (!method.IsCallable) throw new JSTypeError($"{iterable.ToStringJS()} is not async iterable");
        var iterator = method.Call(iterable, []);
        return iterator.IsObject ? iterator : throw new JSTypeError("Result of the Symbol.asyncIterator method is not an object");
    }

    /// <summary>§27.1.6: each result becomes a promise for it, with its value awaited</summary>
    private static JSValue FromSync(JSValue iterator)
    {
        var next = iterator.TsClrGet("next");
        var wrapper = new JSObject { Prototype = Realm.Current.ObjectPrototype };
        wrapper.DefineMethod("next", (_, args) => Wrap(iterator, () => next.Call(iterator, args), closes: true), 1);
        wrapper.DefineMethod("return", (_, args) => iterator.TsClrGet("return") is { IsCallable: true } method
            ? Wrap(iterator, () => method.Call(iterator, args), closes: false)
            : JSValue.FromObject(JSPromise.Resolved(GeneratorBase.Result(args.Length > 0 ? args[0] : JSValue.Undefined, done: true))), 1);
        wrapper.DefineMethod("throw", (_, args) => Wrap(iterator, () =>
        {
            if (iterator.TsClrGet("throw") is { IsCallable: true } method) return method.Call(iterator, args);
            if (iterator.TsClrGet("return") is { IsCallable: true } close) close.Call(iterator, []);
            throw new JSTypeError(GeneratorBase.NoThrowMethod);
        }, closes: true), 1);
        return JSValue.FromObject(wrapper);
    }

    /// <param name="closes">Whether a value that rejects ends the iteration, so that the iterator is closed</param>
    private static JSValue Wrap(JSValue iterator, Func<JSValue> step, bool closes)
    {
        var promise = new JSPromise();
        try
        {
            var result = step();
            if (!result.IsObject) throw new JSTypeError($"Iterator result {result.ToStringJS()} is not an object");
            var done = result.TsClrGet("done").ToBoolean();
            var value = AsyncFunction.ToAwait(result.TsClrGet("value"));
            value.OnSettled(() =>
            {
                if (value.State != JSPromise.PromiseState.Rejected)
                {
                    promise.Resolve(GeneratorBase.Result(value.ResultValue ?? JSValue.Undefined, done));
                    return;
                }
                if (closes && !done)
                {
                    try { if (iterator.TsClrGet("return") is { IsCallable: true } close) close.Call(iterator, []); }
                    catch (JSException) { /* the first error counts */ }
                }
                promise.Reject(value.ResultValue ?? JSValue.Undefined);
            });
        }
        catch (JSException e) { promise.Reject(e.ErrorValue); }
        return JSValue.FromObject(promise);
    }
}
