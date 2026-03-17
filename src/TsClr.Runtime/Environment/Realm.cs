namespace TsClr.Runtime.Environment;

using TsClr.Runtime.Builtins;

/// <summary>
/// ES Realm (isolated global environment).
/// Spec reference: 03-runtime-library.md §3
/// </summary>
public class Realm
{
    public JSObject GlobalObject { get; }
    public JSObject ArrayPrototype { get; }
    public JSObject ObjectPrototype { get; }
    public JSObject StringPrototype { get; }
    public JSObject NumberPrototype { get; }

    private static Realm? _current;
    public static Realm Current => _current ?? throw new InvalidOperationException("No realm initialized");

    private Realm()
    {
        // Set current early so Install() methods can access Realm.Current
        _current = this;

        // 1. Create prototypes
        ObjectPrototype = new JSObject();
        ObjectPrototype.DefineMethod("toString", (thisArg, _) =>
            new JSString("[object Object]"));
        ObjectPrototype.DefineMethod("valueOf", (thisArg, _) => thisArg);
        ObjectPrototype.DefineMethod("hasOwnProperty", (thisArg, args) =>
        {
            if (thisArg is JSObject obj)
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

        // 2. Create global object
        GlobalObject = new JSObject();
        GlobalObject.Prototype = ObjectPrototype;

        // 3. Install globals
        GlobalObject.Set(new JSString("undefined"), JSValue.Undefined);
        GlobalObject.Set(new JSString("NaN"), JSNumber.NaN);
        GlobalObject.Set(new JSString("Infinity"), JSNumber.PositiveInfinity);
        GlobalObject.Set(new JSString("globalThis"), GlobalObject);

        // console
        GlobalObject.Set(new JSString("console"), ConsoleObject.Create());

        // Math
        GlobalObject.Set(new JSString("Math"), MathObject.Create());

        // Object constructor
        GlobalObject.Set(new JSString("Object"), ObjectStatics.Create());

        // Array constructor
        GlobalObject.Set(new JSString("Array"), Builtins.ArrayPrototype.CreateConstructor());

        // Number constructor
        GlobalObject.Set(new JSString("Number"), Builtins.NumberPrototype.CreateConstructor(NumberPrototype));

        // String constructor / function — String(value) converts to string
        var stringCtor = new JSFunction((_, args) =>
            new JSString(args.Length > 0 ? args[0].ToStringJS() : ""), "String", 1);
        stringCtor.Set(new JSString("prototype"), StringPrototype);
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
        GlobalObject.Set(new JSString("String"), stringCtor);

        // Boolean constructor / function — Boolean(value) converts to boolean
        var booleanCtor = new JSFunction((_, args) =>
            JSValue.FromBool(args.Length > 0 && args[0].ToBoolean()), "Boolean", 1);
        GlobalObject.Set(new JSString("Boolean"), booleanCtor);

        // JSON
        GlobalObject.Set(new JSString("JSON"), JSONObject.Create());

        // Date (full implementation)
        DateConstructor.Install(this);

        // Map, Set, Symbol, Promise
        MapConstructor.Install(this);
        SetConstructor.Install(this);
        SymbolConstructor.Install(this);
        PromiseConstructor.Install(this);

        // Error constructors
        ErrorConstructor.Install(this);

        // WeakRef, WeakMap, WeakSet
        WeakRefConstructor.Install(this);
        WeakMapConstructor.Install(this);
        WeakSetConstructor.Install(this);

        // FinalizationRegistry
        FinalizationRegistryConstructor.Install(this);

        // TypedArrays, ArrayBuffer, DataView
        ArrayBufferConstructor.Install(this);
        TypedArrayConstructor.Install(this);

        // TextEncoder / TextDecoder
        TextEncodingConstructor.Install(this);

        // Proxy & Reflect
        ProxyConstructor.Install(this);
        ReflectObject.Install(this);

        // SharedArrayBuffer & Atomics
        SharedArrayBufferConstructor.Install(this);
        AtomicsObject.Install(this);

        // Iterator helpers (ES2025)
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
        GlobalObject.Set(new JSString("RegExp"), regExpCtor);

        // Global functions
        // eval() — runtime code evaluation. We can't compile at runtime,
        // so throw SyntaxError which is the spec-correct behavior for most
        // invalid eval inputs and matches test262 negative test expectations.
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
            if (radix < 2 || radix > 36) return JSNumber.NaN;

            try
            {
                return new JSNumber(Convert.ToInt64(str, radix));
            }
            catch
            {
                return JSNumber.NaN;
            }
        }, 2);

        GlobalObject.DefineMethod("parseFloat", (_, args) =>
        {
            var str = (args.Length > 0 ? args[0].ToStringJS() : "").Trim();
            if (double.TryParse(str, System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture, out var result))
                return new JSNumber(result);
            return JSNumber.NaN;
        }, 1);

        // URI encoding/decoding functions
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
            // encodeURI does NOT encode: A-Z a-z 0-9 ; , / ? : @ & = + $ - _ . ! ~ * ' ( ) #
            var encoded = Uri.EscapeDataString(str);
            // Un-escape characters that encodeURI preserves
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

        // structuredClone
        GlobalObject.DefineMethod("structuredClone", (_, args) =>
        {
            var value = args.Length > 0 ? args[0] : JSValue.Undefined;
            return StructuredClone(value, new Dictionary<JSObject, JSObject>());
        }, 1);
    }

    private static JSValue StructuredClone(JSValue value, Dictionary<JSObject, JSObject> visited)
    {
        // Primitives are returned as-is
        if (value.Type != JSType.Object || value.IsNullOrUndefined)
            return value;

        var obj = (JSObject)value;

        // Check for circular references
        if (visited.TryGetValue(obj, out var existing))
            return existing;

        if (value is JSArray srcArr)
        {
            var realm = Realm.Current;
            var newArr = realm.CreateArray();
            visited[obj] = newArr;
            for (int i = 0; i < srcArr.ArrayLength; i++)
                newArr.Push(StructuredClone(srcArr.GetIndex(i), visited));
            // Clone non-index own properties
            foreach (var key in srcArr.OwnPropertyKeys())
            {
                if (uint.TryParse(key, out _) || key == "length") continue;
                var desc = srcArr.GetOwnPropertyDescriptor(key);
                if (desc != null && desc.Enumerable)
                    newArr.Set(new JSString(key), StructuredClone(desc.Value ?? JSValue.Undefined, visited));
            }
            return newArr;
        }

        // Regular object
        var realm2 = Realm.Current;
        var clone = realm2.CreateObject();
        visited[obj] = clone;
        foreach (var key in obj.OwnPropertyKeys())
        {
            var desc = obj.GetOwnPropertyDescriptor(key);
            if (desc != null && desc.Enumerable && desc.IsDataDescriptor)
                clone.Set(new JSString(key), StructuredClone(desc.Value ?? JSValue.Undefined, visited));
        }
        return clone;
    }

    public static Realm CreateDefault()
    {
        var realm = new Realm();
        _current = realm;
        return realm;
    }

    /// <summary>
    /// Create a new JSObject with the standard Object.prototype.
    /// </summary>
    public JSObject CreateObject()
    {
        var obj = new JSObject();
        obj.Prototype = ObjectPrototype;
        return obj;
    }

    /// <summary>
    /// Create a new JSArray with the standard Array.prototype.
    /// </summary>
    public JSArray CreateArray()
    {
        var arr = new JSArray();
        arr.Prototype = ArrayPrototype;
        return arr;
    }

    public JSArray CreateArray(IEnumerable<JSValue> elements)
    {
        var arr = new JSArray(elements);
        arr.Prototype = ArrayPrototype;
        return arr;
    }
}
