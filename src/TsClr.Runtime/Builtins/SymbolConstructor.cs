using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

public static class SymbolConstructor
{
    public static void Install(Environment.Realm realm)
    {
        var ctor = new JSFunction((_, args) =>
        {
            var desc = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : null;
            return JSValue.FromSymbol(new JSSymbol(desc));
        }, "Symbol", 0);

        // Well-known symbols as static properties
        ctor.Set("iterator", JSValue.FromSymbol(JSSymbol.Iterator));
        ctor.Set("asyncIterator", JSValue.FromSymbol(JSSymbol.AsyncIterator));
        ctor.Set("hasInstance", JSValue.FromSymbol(JSSymbol.HasInstance));
        ctor.Set("toPrimitive", JSValue.FromSymbol(JSSymbol.ToPrimitive));
        ctor.Set("toStringTag", JSValue.FromSymbol(JSSymbol.ToStringTag));
        ctor.Set("dispose", JSValue.FromSymbol(JSSymbol.Dispose));

        ctor.DefineMethod("for", (_, args) =>
        {
            var key = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            return JSValue.FromSymbol(JSSymbol.For(key));
        }, 1);

        ctor.DefineMethod("keyFor", (_, args) =>
        {
            if (args.Length > 0 && args[0].Type == JSType.Symbol)
            {
                var sym = args[0].AsSymbol();
                return JSSymbol.KeyFor(sym);
            }
            return JSValue.Undefined;
        }, 1);

        realm.GlobalObject.Set("Symbol", ctor);
    }
}
