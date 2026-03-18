namespace TsClr.Runtime.Environment;

using TsClr.Runtime.Builtins;
using TsClr.Runtime.WebApis;

/// <summary>
/// ES Realm (isolated global environment).
/// Spec reference: 03-runtime-library.md §3
/// </summary>
public class Realm
{
    public JSObject GlobalObject { get; private set; } = null!;
    public JSObject ArrayPrototype { get; private set; } = null!;
    public JSObject ObjectPrototype { get; private set; } = null!;
    public JSObject StringPrototype { get; private set; } = null!;
    public JSObject NumberPrototype { get; private set; } = null!;

    private static Realm? _current;
    public static Realm Current => _current ?? throw new InvalidOperationException("No realm initialized");

    private Realm()
    {
        // Set current early so Install() methods can access Realm.Current
        _current = this;

        InitializePrototypes();
        InitializeGlobalObject();
        InstallBuiltinConstructors();
        InstallGlobalFunctions();

        // WinterTC Minimum Common Web Platform APIs
        WebApisInstaller.Install(this);
    }

    private void InitializePrototypes()
    {
        ObjectPrototype = new JSObject();
        ObjectPrototype.DefineMethod("toString", (thisArg, _) =>
            new JSString("[object Object]"));
        ObjectPrototype.DefineMethod("valueOf", (thisArg, _) => thisArg);
        ObjectPrototype.DefineMethod("hasOwnProperty", (thisArg, args) =>
        {
            if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
            {
                var key = args.Length > 0 ? args[0].ToStringJS() : "undefined";
                return JSValue.FromBool(obj.GetOwnPropertyDescriptor(key) != null);
            }
            return JSValue.False;
        }, 1);

        ArrayPrototype = Builtins.ArrayPrototype.Create();
        ArrayPrototype.Prototype = ObjectPrototype;

        StringPrototype = Builtins.StringPrototype.Create();
        StringPrototype.Prototype = ObjectPrototype;

        NumberPrototype = Builtins.NumberPrototype.CreatePrototype();
        NumberPrototype.Prototype = ObjectPrototype;
    }

    private void InitializeGlobalObject()
    {
        GlobalObject = new JSObject
        {
            Prototype = ObjectPrototype
        };

        GlobalObject.Set("globalThis", JSValue.FromObject(GlobalObject));

        // Install attribute-driven global bindings (console, Math, JSON,
        // global functions like isNaN/parseInt/encodeURI, timer stubs, etc.)
        Globals.JSBindingRegistry.InstallBuiltins(this);

        // Keep legacy console/Math/JSON for compatibility (binding system
        // may not fully replace these yet due to prototype chain needs)
        if (GlobalObject.Get("console").IsNullOrUndefined)
            GlobalObject.Set("console", ConsoleObject.Create());
        if (GlobalObject.Get("Math").IsNullOrUndefined)
            GlobalObject.Set("Math", MathObject.Create());
        if (GlobalObject.Get("JSON").IsNullOrUndefined)
            GlobalObject.Set("JSON", JSONObject.Create());
    }

    private void InstallBuiltinConstructors()
    {
        GlobalObject.Set("Object", ObjectStatics.Create());
        GlobalObject.Set("Array", Builtins.ArrayPrototype.CreateConstructor());
        GlobalObject.Set("Number", Builtins.NumberPrototype.CreateConstructor(NumberPrototype));

        InstallPrimitiveConstructors();

        DateConstructor.Install(this);
        MapConstructor.Install(this);
        SetConstructor.Install(this);
        SymbolConstructor.Install(this);
        PromiseConstructor.Install(this);
        ErrorConstructor.Install(this);
        WeakRefConstructor.Install(this);
        WeakMapConstructor.Install(this);
        WeakSetConstructor.Install(this);
        FinalizationRegistryConstructor.Install(this);
        ArrayBufferConstructor.Install(this);
        TypedArrayConstructor.Install(this);
        TextEncodingConstructor.Install(this);
        ProxyConstructor.Install(this);
        ReflectObject.Install(this);
        SharedArrayBufferConstructor.Install(this);
        AtomicsObject.Install(this);
        IteratorHelpers.Install(this);

        // RegExp constructor with escape
        var regExpCtor = new JSFunction(
            (_, args) =>
            {
                var pattern = args.Length > 0 ? args[0].ToStringJS() : "";
                var flags = args.Length > 1 ? args[1].ToStringJS() : "";
                return new JSRegExp(pattern, flags);
            },
            (args, _) =>
            {
                var pattern = args.Length > 0 ? args[0].ToStringJS() : "";
                var flags = args.Length > 1 ? args[1].ToStringJS() : "";
                return new JSRegExp(pattern, flags);
            },
            "RegExp", 2
        );
        regExpCtor.DefineMethod("escape", (_, args) =>
        {
            var str = args.Length > 0 ? args[0].ToStringJS() : "";
            return new JSString(System.Text.RegularExpressions.Regex.Escape(str));
        }, 1);
        GlobalObject.Set("RegExp", regExpCtor);
    }

    private void InstallPrimitiveConstructors()
    {
        var stringCtor = new JSFunction((_, args) =>
            new JSString(args.Length > 0 ? args[0].ToStringJS() : ""), "String", 1);
        stringCtor.Set("prototype", StringPrototype);
        stringCtor.DefineMethod("fromCharCode", (_, args) =>
        {
            var chars = new char[args.Length];
            for (int i = 0; i < args.Length; i++)
                chars[i] = (char)(int)args[i].ToNumber();
            return new JSString(new string(chars));
        }, 1);
        stringCtor.DefineMethod("fromCodePoint", (_, args) =>
        {
            var sb = new System.Text.StringBuilder();
            foreach (var arg in args)
            {
                var cp = (int)arg.ToNumber();
                sb.Append(char.ConvertFromUtf32(cp));
            }
            return new JSString(sb.ToString());
        }, 1);
        GlobalObject.Set("String", stringCtor);

        var booleanCtor = new JSFunction((_, args) =>
            JSValue.FromBool(args.Length > 0 && args[0].ToBoolean()), "Boolean", 1);
        GlobalObject.Set("Boolean", booleanCtor);
    }

    private void InstallGlobalFunctions()
    {
        GlobalObject.DefineMethod("eval", (_, args) =>
        {
            if (args.Length > 0 && args[0].Type == JSType.String)
                throw new JSSyntaxError("eval is not supported in TsClr AOT compilation");
            return args.Length > 0 ? args[0] : JSValue.Undefined;
        }, 1);

        GlobalObject.DefineMethod("isNaN", (_, args) =>
            JSValue.FromBool(double.IsNaN(args.Length > 0 ? args[0].ToNumber() : double.NaN)), 1);

        GlobalObject.DefineMethod("isFinite", (_, args) =>
        {
            var n = args.Length > 0 ? args[0].ToNumber() : double.NaN;
            return JSValue.FromBool(!double.IsNaN(n) && !double.IsInfinity(n));
        }, 1);

        GlobalObject.DefineMethod("parseInt", (_, args) =>
        {
            var str = (args.Length > 0 ? args[0].ToStringJS() : "").Trim();
            var radix = args.Length > 1 ? (int)args[1].ToNumber() : 0;
            if (radix == 0) radix = 10;
            if (radix is < 2 or > 36) return JSNumber.NaN;
            try { return JSNumber.Create(Convert.ToInt64(str, radix)); }
            catch { return JSNumber.NaN; }
        }, 2);

        GlobalObject.DefineMethod("parseFloat", (_, args) =>
        {
            var str = (args.Length > 0 ? args[0].ToStringJS() : "").Trim();
            if (double.TryParse(str, System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture, out var result))
                return JSNumber.Create(result);
            return JSNumber.NaN;
        }, 1);

        GlobalObject.DefineMethod("encodeURIComponent", (_, args) =>
        {
            var str = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            return new JSString(Uri.EscapeDataString(str));
        }, 1);

        GlobalObject.DefineMethod("decodeURIComponent", (_, args) =>
        {
            var str = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            return new JSString(Uri.UnescapeDataString(str));
        }, 1);

        GlobalObject.DefineMethod("encodeURI", (_, args) =>
        {
            var str = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            var encoded = Uri.EscapeDataString(str);
            encoded = encoded
                .Replace("%3B", ";").Replace("%2C", ",").Replace("%2F", "/")
                .Replace("%3F", "?").Replace("%3A", ":").Replace("%40", "@")
                .Replace("%26", "&").Replace("%3D", "=").Replace("%2B", "+")
                .Replace("%24", "$").Replace("%23", "#")
                .Replace("%21", "!").Replace("%27", "'").Replace("%28", "(").Replace("%29", ")").Replace("%2A", "*");
            return new JSString(encoded);
        }, 1);

        GlobalObject.DefineMethod("decodeURI", (_, args) =>
        {
            var str = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            return new JSString(Uri.UnescapeDataString(str));
        }, 1);
    }

    public static Realm CreateDefault()
    {
        var realm = new Realm();
        _current = realm;
        return realm;
    }

    public JSObject CreateObject()
    {
        var obj = new JSObject
        {
            Prototype = ObjectPrototype
        };
        return obj;
    }

    public JSArray CreateArray()
    {
        var arr = new JSArray
        {
            Prototype = ArrayPrototype
        };
        return arr;
    }

    public JSArray CreateArray(IEnumerable<JSValue> elements)
    {
        var arr = new JSArray(elements)
        {
            Prototype = ArrayPrototype
        };
        return arr;
    }
}
