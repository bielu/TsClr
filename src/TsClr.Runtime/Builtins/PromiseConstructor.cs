using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

using TsClr.Runtime.Async;

/// <summary>
/// Promise constructor backed by real JSPromise with event loop integration.
/// </summary>
public static class PromiseConstructor
{
    public static void Install(Environment.Realm realm)
    {
        var proto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        // Install .then, .catch, .finally on the prototype
        JSPromise.InstallPrototypeMethods(proto);

        var ctor = new JSFunction(
            (_, args) =>
            {
                var executor = args.Length > 0 ? args[0] : JSValue.Undefined;
                var p = executor.IsCallable ? JSPromise.FromExecutor(executor) : new JSPromise();
                p.Prototype = proto;
                return p;
            },
            (args, _) =>
            {
                var executor = args.Length > 0 ? args[0] : JSValue.Undefined;
                var p = executor.IsCallable ? JSPromise.FromExecutor(executor) : new JSPromise();
                p.Prototype = proto;
                return p;
            },
            "Promise", 1
        );

        ctor.DefineMethod("resolve", (_, args) =>
        {
            var value = args.Length > 0 ? args[0] : JSValue.Undefined;
            if (value.Type == JSType.Object && value.AsObject() is JSPromise existingPromise) return existingPromise;
            var p = JSPromise.Resolved(value);
            p.Prototype = proto;
            return p;
        }, 1);

        ctor.DefineMethod("reject", (_, args) =>
        {
            var reason = args.Length > 0 ? args[0] : JSValue.Undefined;
            var p = JSPromise.Rejected(reason);
            p.Prototype = proto;
            return p;
        }, 1);

        ctor.DefineMethod("all", (_, args) =>
        {
            var iterable = args.Length > 0 ? args[0] : JSValue.Undefined;
            if (iterable.Type == JSType.Object && iterable.AsObject() is JSArray arr)
            {
                var results = new JSValue[arr.ArrayLength];
                var remaining = arr.ArrayLength;
                var resultPromise = new JSPromise
                {
                    Prototype = proto
                };

                if (remaining == 0)
                {
                    resultPromise.Resolve(realm.CreateArray());
                    return resultPromise;
                }

                for (int i = 0; i < arr.ArrayLength; i++)
                {
                    var idx = i;
                    var item = arr.GetIndex(i);
                    if (item.Type == JSType.Object && item.AsObject() is JSPromise itemPromise)
                    {
                        itemPromise.Then(
                            new JSNativeFunction((__, a) =>
                            {
                                results[idx] = a.Length > 0 ? a[0] : JSValue.Undefined;
                                if (Interlocked.Decrement(ref remaining) == 0)
                                    resultPromise.Resolve(realm.CreateArray(results));
                                return JSValue.Undefined;
                            }),
                            new JSNativeFunction((__, a) =>
                            {
                                resultPromise.Reject(a.Length > 0 ? a[0] : JSValue.Undefined);
                                return JSValue.Undefined;
                            })
                        );
                    }
                    else
                    {
                        results[idx] = item;
                        if (Interlocked.Decrement(ref remaining) == 0)
                            resultPromise.Resolve(realm.CreateArray(results));
                    }
                }
                return resultPromise;
            }
            return JSPromise.Resolved(realm.CreateArray());
        }, 1);

        ctor.DefineMethod("race", (_, args) =>
        {
            var iterable = args.Length > 0 ? args[0] : JSValue.Undefined;
            var resultPromise = new JSPromise
            {
                Prototype = proto
            };

            if (iterable.Type == JSType.Object && iterable.AsObject() is JSArray arr)
            {
                for (int i = 0; i < arr.ArrayLength; i++)
                {
                    var item = arr.GetIndex(i);
                    if (item.Type == JSType.Object && item.AsObject() is JSPromise itemPromise)
                    {
                        itemPromise.Then(
                            new JSNativeFunction((__, a) => { resultPromise.Resolve(a.Length > 0 ? a[0] : JSValue.Undefined); return JSValue.Undefined; }),
                            new JSNativeFunction((__, a) => { resultPromise.Reject(a.Length > 0 ? a[0] : JSValue.Undefined); return JSValue.Undefined; })
                        );
                    }
                    else
                    {
                        resultPromise.Resolve(item);
                        break;
                    }
                }
            }
            return resultPromise;
        }, 1);

        ctor.DefineMethod("allSettled", (_, args) =>
        {
            var iterable = args.Length > 0 ? args[0] : JSValue.Undefined;
            var resultPromise = new JSPromise
            {
                Prototype = proto
            };

            if (iterable.Type == JSType.Object && iterable.AsObject() is JSArray arr)
            {
                var results = new JSValue[arr.ArrayLength];
                var remaining = arr.ArrayLength;

                if (remaining == 0)
                {
                    resultPromise.Resolve(realm.CreateArray());
                    return resultPromise;
                }

                for (int i = 0; i < arr.ArrayLength; i++)
                {
                    var idx = i;
                    var item = arr.GetIndex(i);
                    if (item.Type == JSType.Object && item.AsObject() is JSPromise itemPromise)
                    {
                        itemPromise.Then(
                            new JSNativeFunction((__, a) =>
                            {
                                var obj = realm.CreateObject();
                                obj.Set("status", "fulfilled");
                                obj.Set("value", a.Length > 0 ? a[0] : JSValue.Undefined);
                                results[idx] = obj;
                                if (Interlocked.Decrement(ref remaining) == 0)
                                    resultPromise.Resolve(realm.CreateArray(results));
                                return JSValue.Undefined;
                            }),
                            new JSNativeFunction((__, a) =>
                            {
                                var obj = realm.CreateObject();
                                obj.Set("status", "rejected");
                                obj.Set("reason", a.Length > 0 ? a[0] : JSValue.Undefined);
                                results[idx] = obj;
                                if (Interlocked.Decrement(ref remaining) == 0)
                                    resultPromise.Resolve(realm.CreateArray(results));
                                return JSValue.Undefined;
                            })
                        );
                    }
                    else
                    {
                        var obj = realm.CreateObject();
                        obj.Set("status", "fulfilled");
                        obj.Set("value", item);
                        results[idx] = obj;
                        if (Interlocked.Decrement(ref remaining) == 0)
                            resultPromise.Resolve(realm.CreateArray(results));
                    }
                }
            }
            else
            {
                resultPromise.Resolve(realm.CreateArray());
            }
            return resultPromise;
        }, 1);

        ctor.DefineMethod("any", (_, args) =>
        {
            var iterable = args.Length > 0 ? args[0] : JSValue.Undefined;
            var resultPromise = new JSPromise
            {
                Prototype = proto
            };

            if (iterable.Type == JSType.Object && iterable.AsObject() is JSArray arr)
            {
                if (arr.ArrayLength == 0)
                {
                    // Reject with AggregateError
                    var errObj = realm.CreateObject();
                    errObj.Set("message", "All promises were rejected");
                    errObj.Set("errors", realm.CreateArray());
                    resultPromise.Reject(errObj);
                    return resultPromise;
                }

                var errors = new JSValue[arr.ArrayLength];
                var remaining = arr.ArrayLength;

                for (int i = 0; i < arr.ArrayLength; i++)
                {
                    var idx = i;
                    var item = arr.GetIndex(i);
                    if (item.Type == JSType.Object && item.AsObject() is JSPromise itemPromise)
                    {
                        itemPromise.Then(
                            new JSNativeFunction((__, a) =>
                            {
                                resultPromise.Resolve(a.Length > 0 ? a[0] : JSValue.Undefined);
                                return JSValue.Undefined;
                            }),
                            new JSNativeFunction((__, a) =>
                            {
                                errors[idx] = a.Length > 0 ? a[0] : JSValue.Undefined;
                                if (Interlocked.Decrement(ref remaining) == 0)
                                {
                                    var errObj = realm.CreateObject();
                                    errObj.Set("message", "All promises were rejected");
                                    errObj.Set("errors", realm.CreateArray(errors));
                                    resultPromise.Reject(errObj);
                                }
                                return JSValue.Undefined;
                            })
                        );
                    }
                    else
                    {
                        // Non-promise value resolves immediately
                        resultPromise.Resolve(item);
                    }
                }
            }
            else
            {
                var errObj = realm.CreateObject();
                errObj.Set("message", "All promises were rejected");
                errObj.Set("errors", realm.CreateArray());
                resultPromise.Reject(errObj);
            }
            return resultPromise;
        }, 1);

        ctor.DefineMethod("withResolvers", (_, __) =>
        {
            var result = realm.CreateObject();
            var p = new JSPromise
            {
                Prototype = proto
            };
            result.Set("promise", p);
            result.Set("resolve", new JSNativeFunction((___, a) =>
            {
                p.Resolve(a.Length > 0 ? a[0] : JSValue.Undefined);
                return JSValue.Undefined;
            }));
            result.Set("reject", new JSNativeFunction((___, a) =>
            {
                p.Reject(a.Length > 0 ? a[0] : JSValue.Undefined);
                return JSValue.Undefined;
            }));
            return result;
        }, 0);

        ctor.Set("prototype", proto);
        realm.GlobalObject.Set("Promise", ctor);
    }

    /// <summary>
    /// Create a Promise that resolves to the result of the given function.
    /// Used by Array.fromAsync and similar APIs.
    /// </summary>
    public static JSPromise CreateResolvedPromise(Environment.Realm realm, Func<JSValue> fn)
    {
        try
        {
            var result = fn();
            return JSPromise.Resolved(result);
        }
        catch (Exception ex)
        {
            return JSPromise.Rejected(JSValue.FromString(ex.Message));
        }
    }
}
