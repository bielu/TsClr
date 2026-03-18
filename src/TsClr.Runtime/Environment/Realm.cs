using TsClr.Runtime.CilBinding;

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
        InstallWebApis();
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

        // Install attribute-driven global bindings
        // Static bindings (Math, JSON, global functions, encoding, navigator, etc.)
        JSBindingRegistry.InstallBuiltins(this);
        // Instance bindings (need dependencies)
        JSBindingRegistry.Install(this, new Globals.Console());
        JSBindingRegistry.Install(this, new WebApis.PerformanceBindings());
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
        // Error, TypeError, RangeError, etc. auto-installed via [JSExport] with prototype inheritance
        WeakRefConstructor.Install(this);
        WeakMapConstructor.Install(this);
        WeakSetConstructor.Install(this);
        FinalizationRegistryConstructor.Install(this);
        ArrayBufferConstructor.Install(this);
        TypedArrayConstructor.Install(this);
        // TextEncoder/TextDecoder auto-installed via [JSExport] in InstallBuiltins
        ProxyConstructor.Install(this);
        // Reflect auto-installed via [JSExport] in InstallBuiltins (ReflectBindings)
        SharedArrayBufferConstructor.Install(this);
        // Atomics auto-installed via [JSExport] in InstallBuiltins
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

    // Global functions (eval, isNaN, parseInt, encodeURI, etc.) are now
    // handled by Globals.GlobalFunctions binding class via InstallBuiltins().

    private static readonly HttpClient SharedHttpClient = new() { Timeout = TimeSpan.FromSeconds(30) };

    private void InstallWebApis()
    {
        // FetchApi needs HttpClient injection — registered as instance binding
        JSBindingRegistry.Install(this, new WebApis.FetchApi(SharedHttpClient));

        // XHR needs HttpClient configured before auto-discovery
        WebApis.XmlHttpRequest.Configure(SharedHttpClient);

        // Auto-installed via [JSExport] in InstallBuiltins:
        // AbortController, AbortSignal, CompressionStream, DecompressionStream,
        // URL, URLSearchParams, ReadableStream, WritableStream, TransformStream

        // structuredClone
        GlobalObject.DefineMethod("structuredClone", (_, args) =>
        {
            var value = args.Length > 0 ? args[0] : JSValue.Undefined;
            return StructuredClone(value, new Dictionary<JSObject, JSObject>());
        }, 1);
    }

    private static JSValue StructuredClone(JSValue value, Dictionary<JSObject, JSObject> visited)
    {
        if (value.Type != JSType.Object || value.IsNullOrUndefined) return value;
        var obj = value.AsObject();
        if (visited.TryGetValue(obj, out var existing)) return JSValue.FromObject(existing);

        if (obj is JSArray srcArr)
        {
            var r = Current;
            var newArr = r.CreateArray();
            visited[obj] = newArr;
            for (int i = 0; i < srcArr.ArrayLength; i++)
                newArr.Push(StructuredClone(srcArr.GetIndex(i), visited));
            foreach (var key in srcArr.OwnPropertyKeys())
            {
                if (uint.TryParse(key, out _) || key == "length") continue;
                var desc = srcArr.GetOwnPropertyDescriptor(key);
                if (desc != null && desc.Enumerable)
                    newArr.Set(key, StructuredClone(desc.Value ?? JSValue.Undefined, visited));
            }
            return JSValue.FromObject(newArr);
        }

        var clone = Current.CreateObject();
        visited[obj] = clone;
        foreach (var key in obj.OwnPropertyKeys())
        {
            var desc = obj.GetOwnPropertyDescriptor(key);
            if (desc != null && desc.Enumerable && desc.IsDataDescriptor)
                clone.Set(key, StructuredClone(desc.Value ?? JSValue.Undefined, visited));
        }
        return JSValue.FromObject(clone);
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
