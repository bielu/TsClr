using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// Symbol constructor binding.
///
/// Symbol is non-standard: Symbol("desc") returns a symbol primitive (not an object),
/// and `new Symbol()` must throw. The [JSExport] auto-discovery system can't model this
/// because it always wraps constructor results as objects.
///
/// We keep a manual Install() for the custom call-vs-new behavior, but use the
/// [JSExport] pattern for member naming. The well-known symbols and static methods
/// (Symbol.for, Symbol.keyFor) are defined as public statics so they can be
/// installed on the constructor function.
/// </summary>
public class SymbolConstructor : ICreatePrototype
{
    // Well-known symbols — installed as static properties on the Symbol constructor
    [JSExport("iterator")]
    public static JSValue Iterator => JSValue.FromSymbol(JSSymbol.Iterator);

    [JSExport("asyncIterator")]
    public static JSValue AsyncIterator => JSValue.FromSymbol(JSSymbol.AsyncIterator);

    [JSExport("hasInstance")]
    public static JSValue HasInstance => JSValue.FromSymbol(JSSymbol.HasInstance);

    [JSExport("toPrimitive")]
    public static JSValue ToPrimitive => JSValue.FromSymbol(JSSymbol.ToPrimitive);

    [JSExport("toStringTag")]
    public static JSValue ToStringTag => JSValue.FromSymbol(JSSymbol.ToStringTag);

    /// <summary>Only the then of a promise asks for it</summary>
    [JSExport("species")]
    public static JSValue Species => JSValue.FromSymbol(JSSymbol.Species);

    [JSExport("dispose")]
    public static JSValue Dispose => JSValue.FromSymbol(JSSymbol.Dispose);

    // Symbol.for(key) — global symbol registry lookup/create
    [JSExport("for")]
    public static JSValue SymbolFor(string key)
    {
        return JSValue.FromSymbol(JSSymbol.For(key));
    }

    // Symbol.keyFor(sym) — reverse lookup in global registry
    [JSExport("keyFor")]
    public static JSValue KeyFor(JSValue[] args)
    {
        if (args.Length > 0 && args[0].Type == JSType.Symbol)
        {
            var sym = args[0].AsSymbol();
            return JSSymbol.KeyFor(sym);
        }
        return JSValue.Undefined;
    }

    /// <summary>
    /// Manual install required because Symbol() as a function call returns a primitive
    /// symbol, while new Symbol() must throw TypeError. The auto-discovery system
    /// cannot model this non-standard calling convention.
    /// </summary>
    public static void Register(Environment.Realm realm)
    {
        var ctor = new JSFunction(Call, "Symbol", 0);

        // Install well-known symbols as static properties
        ctor.TsClrSet("iterator", Iterator);
        ctor.TsClrSet("asyncIterator", AsyncIterator);
        ctor.TsClrSet("hasInstance", HasInstance);
        ctor.TsClrSet("toPrimitive", ToPrimitive);
        ctor.TsClrSet("toStringTag", ToStringTag);
        ctor.TsClrSet("species", Species);
        ctor.TsClrSet("dispose", Dispose);

        // Install static methods
        ctor.DefineMethod("for", ForMethod, 1);
        ctor.DefineMethod("keyFor", KeyForMethod, 1);

        realm.GlobalObject.TsClrSet("Symbol", ctor);
    }

    private static JSValue Call(JSValue thisArg, JSValue[] args)
    {
        var desc = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : null;
        return JSValue.FromSymbol(new JSSymbol(desc));
    }

    private static JSValue ForMethod(JSValue thisArg, JSValue[] args)
        => SymbolFor(args.Length > 0 ? args[0].ToStringJS() : "undefined");

    private static JSValue KeyForMethod(JSValue thisArg, JSValue[] args)
        => KeyFor(args);
}
