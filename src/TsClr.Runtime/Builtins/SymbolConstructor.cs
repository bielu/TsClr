namespace TsClr.Runtime.Builtins;

public static class SymbolConstructor
{
    public static void Install(Environment.Realm realm)
    {
        var ctor = new JSFunction((_, args) =>
        {
            var desc = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : null;
            return new JSSymbol(desc);
        }, "Symbol", 0);

        // Well-known symbols as static properties
        ctor.Set("iterator", JSSymbol.Iterator);
        ctor.Set("asyncIterator", JSSymbol.AsyncIterator);
        ctor.Set("hasInstance", JSSymbol.HasInstance);
        ctor.Set("toPrimitive", JSSymbol.ToPrimitive);
        ctor.Set("toStringTag", JSSymbol.ToStringTag);
        ctor.Set("dispose", JSSymbol.Dispose);

        ctor.DefineMethod("for", (_, args) =>
        {
            var key = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            return JSSymbol.For(key);
        }, 1);

        ctor.DefineMethod("keyFor", (_, args) =>
        {
            if (args.Length > 0 && args[0] is JSSymbol sym)
                return JSSymbol.KeyFor(sym) ?? JSValue.Undefined;
            return JSValue.Undefined;
        }, 1);

        realm.GlobalObject.Set("Symbol", ctor);
    }
}
