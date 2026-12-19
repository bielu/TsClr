using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// Proxy constructor and Proxy.revocable.
/// </summary>
public class ProxyConstructor : ICreatePrototype
{
    public static void Register(Environment.Realm realm)
    {
        var ctor = new JSFunction(Call, Construct, "Proxy", 2);
        ctor.DefineMethod("revocable", (_, args) => Revocable(Environment.Realm.Current, args), 2);
        realm.GlobalObject.TsClrSet("Proxy", ctor);
    }

    private static JSValue Call(JSValue thisArg, JSValue[] args)
        => throw new JSTypeError("Constructor Proxy requires 'new'");

    private static JSValue Construct(JSValue[] args, JSValue? newTarget)
    {
        if (args.Length < 2)
            throw new JSTypeError("Cannot create proxy with a non-object as target or handler");
        var target = (args[0].Type == JSType.Object ? args[0].AsObject() : null) ?? throw new JSTypeError("Cannot create proxy with a non-object as target");
        var handler = (args[1].Type == JSType.Object ? args[1].AsObject() : null) ?? throw new JSTypeError("Cannot create proxy with a non-object as handler");
        return JSProxy.Create(target, handler);
    }

    private static JSValue Revocable(Environment.Realm realm, JSValue[] args)
    {
        if (args.Length < 2)
            throw new JSTypeError("Cannot create proxy with a non-object as target or handler");
        var target = (args[0].Type == JSType.Object ? args[0].AsObject() : null) ?? throw new JSTypeError("Cannot create proxy with a non-object as target");
        var handler = (args[1].Type == JSType.Object ? args[1].AsObject() : null) ?? throw new JSTypeError("Cannot create proxy with a non-object as handler");

        var proxy = JSProxy.Create(target, handler);
        var result = realm.CreateObject();
        result.TsClrSet("proxy", proxy);
        result.TsClrSet("revoke", new JSNativeFunction(Revoke));
        return result;
    }

    private static JSValue Revoke(JSValue thisArg, JSValue[] args)
    {
        // Revoking is complex — for MVP, just return undefined
        return JSValue.Undefined;
    }
}
