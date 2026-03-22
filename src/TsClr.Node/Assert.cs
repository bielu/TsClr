using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
///   import assert from 'assert';
///   assert.strictEqual(1, 1);
///   assert.deepStrictEqual({ a: 1 }, { a: 1 });
///   assert.throws(() => { throw new Error(); });
/// </summary>
[JSExport(Module = "assert")]
public static class Assert
{
    [JSExport("ok")]
    public static void Ok(JSValue[] args)
    {
        var value = args.Length > 0 ? args[0] : JSValue.Undefined;
        var message = args.Length > 1 ? args[1].ToStringJS() : "The expression evaluated to a falsy value";
        if (!value.ToBoolean())
            ThrowAssertionError(message, value, JSValue.True, "ok");
    }

    public static void StrictEqual(JSValue[] args)
    {
        var actual = args.Length > 0 ? args[0] : JSValue.Undefined;
        var expected = args.Length > 1 ? args[1] : JSValue.Undefined;
        var message = args.Length > 2 ? args[2].ToStringJS() : null;
        if (!StrictEquals(actual, expected))
            ThrowAssertionError(message ?? $"Expected values to be strictly equal", actual, expected, "strictEqual");
    }

    public static void NotStrictEqual(JSValue[] args)
    {
        var actual = args.Length > 0 ? args[0] : JSValue.Undefined;
        var expected = args.Length > 1 ? args[1] : JSValue.Undefined;
        var message = args.Length > 2 ? args[2].ToStringJS() : null;
        if (StrictEquals(actual, expected))
            ThrowAssertionError(message ?? $"Expected values to be strictly unequal", actual, expected, "notStrictEqual");
    }

    public static void DeepStrictEqual(JSValue[] args)
    {
        var actual = args.Length > 0 ? args[0] : JSValue.Undefined;
        var expected = args.Length > 1 ? args[1] : JSValue.Undefined;
        var message = args.Length > 2 ? args[2].ToStringJS() : null;
        if (!DeepEqual(actual, expected))
            ThrowAssertionError(message ?? "Expected values to be deeply strictly equal", actual, expected, "deepStrictEqual");
    }

    public static void NotDeepStrictEqual(JSValue[] args)
    {
        var actual = args.Length > 0 ? args[0] : JSValue.Undefined;
        var expected = args.Length > 1 ? args[1] : JSValue.Undefined;
        var message = args.Length > 2 ? args[2].ToStringJS() : null;
        if (DeepEqual(actual, expected))
            ThrowAssertionError(message ?? "Expected values not to be deeply strictly equal", actual, expected, "notDeepStrictEqual");
    }

    public static void Throws(JSValue[] args)
    {
        var fn = args.Length > 0 ? args[0] : JSValue.Undefined;
        var message = args.Length > 1 && args[1].IsString ? args[1].ToStringJS() : null;
        try
        {
            fn.Call(JSValue.Undefined);
        }
        catch
        {
            return; // Expected
        }
        ThrowAssertionError(message ?? "Missing expected exception", JSValue.Undefined, JSValue.Undefined, "throws");
    }

    public static void DoesNotThrow(JSValue[] args)
    {
        var fn = args.Length > 0 ? args[0] : JSValue.Undefined;
        try
        {
            fn.Call(JSValue.Undefined);
        }
        catch (Exception ex)
        {
            ThrowAssertionError($"Got unwanted exception: {ex.Message}", JSValue.Undefined, JSValue.Undefined, "doesNotThrow");
        }
    }

    public static void Fail(JSValue[] args)
    {
        var message = args.Length > 0 ? args[0].ToStringJS() : "Failed";
        ThrowAssertionError(message, JSValue.Undefined, JSValue.Undefined, "fail");
    }

    public static void Match(JSValue[] args)
    {
        var str = args.Length > 0 ? args[0].ToStringJS() : "";
        var regexp = args.Length > 1 ? args[1] : JSValue.Undefined;
        var message = args.Length > 2 ? args[2].ToStringJS() : null;
        if (regexp.AsRegExp() is { } re)
        {
            if (!re.DotNetRegex.IsMatch(str))
                ThrowAssertionError(message ?? $"The input did not match the regular expression", JSValue.FromString(str), regexp, "match");
        }
    }

    public static void IfError(JSValue[] args)
    {
        var value = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (!value.IsNullOrUndefined)
            throw new JSException(value);
    }

    public static JSValue Rejects(JSValue[] args)
    {
        var asyncFn = args.Length > 0 ? args[0] : JSValue.Undefined;
        var message = args.Length > 1 && args[1].IsString ? args[1].ToStringJS() : null;

        // Call the async fn and expect it to reject
        JSValue result;
        try
        {
            result = asyncFn.IsCallable ? asyncFn.Call(JSValue.Undefined) : asyncFn;
        }
        catch
        {
            // If the function throws synchronously, treat it as a rejection (expected)
            var resolvedPromise = new JSPromise { Prototype = Realm.Current.ObjectPrototype };
            resolvedPromise.Resolve(JSValue.Undefined);
            return resolvedPromise;
        }

        if (result.AsPromise() is { } p)
        {
            var outerPromise = new JSPromise { Prototype = Realm.Current.ObjectPrototype };
            p.Then(
                JSValue.FromObject(new JSNativeFunction((_, _a) =>
                {
                    ThrowAssertionError(message ?? "Missing expected rejection", JSValue.Undefined, JSValue.Undefined, "rejects");
                    return JSValue.Undefined;
                })),
                JSValue.FromObject(new JSNativeFunction((_, _a) =>
                {
                    outerPromise.Resolve(JSValue.Undefined); // rejection was expected
                    return JSValue.Undefined;
                }))
            );
            return outerPromise;
        }

        ThrowAssertionError(message ?? "Expected promise to be rejected", JSValue.Undefined, JSValue.Undefined, "rejects");
        return JSValue.Undefined;
    }

    // Helpers

    [JSIgnore]
    private static bool StrictEquals(JSValue a, JSValue b) =>
        TsClr.Runtime.Operations.JSRuntime.StrictEquals(a, b);

    [JSIgnore]
    private static bool DeepEqual(JSValue a, JSValue b)
    {
        if (a.Type != b.Type) return false;
        if (a.IsNumber) return a.AsNumber() == b.AsNumber() || (double.IsNaN(a.AsNumber()) && double.IsNaN(b.AsNumber()));
        if (a.IsString) return a.AsString() == b.AsString();
        if (a.IsBoolean) return a.ToBoolean() == b.ToBoolean();
        if (a.IsNullOrUndefined) return true;
        if (!a.IsObject || !b.IsObject) return false;
        var objA = a.AsObject();
        var objB = b.AsObject();
        var keysA = objA.OwnPropertyKeys();
        var keysB = objB.OwnPropertyKeys();
        if (keysA.Length != keysB.Length) return false;
        foreach (var key in keysA)
            if (!DeepEqual(objA.TsClrGet(key), objB.TsClrGet(key))) return false;
        return true;
    }

    [JSIgnore]
    private static void ThrowAssertionError(string message, JSValue actual, JSValue expected, string op)
    {
        var err = Realm.Current.CreateObject();
        err.TsClrSet("message", message);
        err.TsClrSet("name", "AssertionError");
        err.TsClrSet("actual", actual);
        err.TsClrSet("expected", expected);
        err.TsClrSet("operator", op);
        throw new JSException(JSValue.FromObject(err));
    }
}
