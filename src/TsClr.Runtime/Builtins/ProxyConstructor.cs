namespace TsClr.Runtime.Builtins;

/// <summary>
/// Proxy constructor and Proxy.revocable.
/// </summary>
public static class ProxyConstructor
{
    public static void Install(Environment.Realm realm)
    {
        var ctor = new JSFunction(
            (_, args) => throw new JSTypeError("Constructor Proxy requires 'new'"),
            (args, _) =>
            {
                if (args.Length < 2)
                    throw new JSTypeError("Cannot create proxy with a non-object as target or handler");
                var target = args[0] as JSObject ?? throw new JSTypeError("Cannot create proxy with a non-object as target");
                var handler = args[1] as JSObject ?? throw new JSTypeError("Cannot create proxy with a non-object as handler");
                return new JSProxy(target, handler);
            },
            "Proxy", 2
        );

        ctor.DefineMethod("revocable", (_, args) =>
        {
            if (args.Length < 2)
                throw new JSTypeError("Cannot create proxy with a non-object as target or handler");
            var target = args[0] as JSObject ?? throw new JSTypeError("Cannot create proxy with a non-object as target");
            var handler = args[1] as JSObject ?? throw new JSTypeError("Cannot create proxy with a non-object as handler");

            var proxy = new JSProxy(target, handler);
            var result = realm.CreateObject();
            result.Set(new JSString("proxy"), proxy);
            result.Set(new JSString("revoke"), new JSNativeFunction((__, ___) =>
            {
                // Revoking is complex — for MVP, just return undefined
                return JSValue.Undefined;
            }));
            return result;
        }, 2);

        realm.GlobalObject.Set(new JSString("Proxy"), ctor);
    }
}
