using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Environment;

/// <summary>
/// ES Realm (isolated global environment).
/// Spec reference: 03-runtime-library.md §3
/// </summary>
public class Realm
{
    public JSObject GlobalObject { get; private set; } = null!;
    public JSObject ArrayPrototype { get; private set; } = null!;

    /// <summary>The Symbol.iterator that arrays have as long as nobody replaces it</summary>
    internal JSObject ArrayIterate { get; private set; } = null!;

    /// <summary>The Error constructor of this realm, whose stackTraceLimit says how much stack a new error keeps</summary>
    internal JSObject? ErrorConstructor { get; set; }
    public JSObject ObjectPrototype { get; private set; } = null!;
    public JSObject StringPrototype { get; private set; } = null!;
    public JSObject NumberPrototype { get; private set; } = null!;
    public JSObject? IteratorPrototype { get; internal set; }
    /// <summary>The prototype of the iterators of arrays, maps, sets and strings</summary>
    internal JSObject? NativeIteratorPrototype { get; set; }
    public JSObject BigIntPrototype { get; private set; } = null!;
    public JSObject FunctionPrototype { get; private set; } = null!;
    /// <summary>%GeneratorFunction.prototype%, the prototype of every generator function</summary>
    public JSObject GeneratorFunctionPrototype { get; private set; } = null!;

    /// <summary>%ThrowTypeError% (ES §10.2.4.1), one for the realm: the getter and setter of what strict code may not read</summary>
    public JSFunction ThrowTypeError { get; } = new JSNativeFunction((_, _) =>
        throw new JSTypeError("'caller', 'callee', and 'arguments' properties may not be accessed on strict mode functions or the arguments objects for calls to them"),
        "%ThrowTypeError%");

    /// <summary>%AsyncGeneratorFunction.prototype%, the prototype of every async generator function</summary>
    public JSObject AsyncGeneratorFunctionPrototype { get; private set; } = null!;

    /// <summary>Function.prototype[Symbol.hasInstance]; instanceof does not need to call it</summary>
    internal JSObject OrdinaryHasInstance { get; private set; } = null!;

    /// <summary>What all generators inherit from, made when the first generator function is</summary>
    internal JSObject? GeneratorPrototype { get; set; }
    internal JSObject? AsyncGeneratorPrototype { get; set; }

    private static Realm? _current;
    internal static Realm? CurrentOrNull => _current;
    public static Realm Current => _current ?? throw new InvalidOperationException("No realm initialized");

    private Realm()
    {
        // Set current early so Install() methods can access Realm.Current
        _current = this;

        InitializePrototypes();
        InitializeGlobalObject();
        InstallWebApis();
        LinkConstructors();
    }

    private void InitializePrototypes()
    {
        ObjectPrototype = new JSObject();

        // FunctionPrototype must be initialized BEFORE any other prototypes,
        // because creating methods (JSNativeFunction) sets their [[Prototype]]
        // to FunctionPrototype for call/apply/bind support.
        // Function.prototype is a special callable object (ES §20.2.3)
        // Using JSNativeFunction so typeof returns "function"
        FunctionPrototype = new JSNativeFunction((_, __) => JSValue.Undefined, "");
        FunctionPrototype.Prototype = ObjectPrototype;
        // Function.prototype is not constructable — no .prototype property (ES §20.2.3)
        FunctionPrototype.GetProperties().Remove("prototype");
        // §20.2.3.6: a class that has a Symbol.hasInstance of its own calls this one for the usual answer
        OrdinaryHasInstance = new JSNativeFunction((thisArg, args) =>
            JSValue.FromBool(thisArg.IsCallable && Operations.JSRuntime.OrdinaryHasInstance(args.Length > 0 ? args[0] : JSValue.Undefined, thisArg)),
            "[Symbol.hasInstance]", 1);
        FunctionPrototype.DefineOwnProperty(JSSymbol.HasInstance.PropertyKey, PropertyDescriptor.Data(JSValue.FromObject(OrdinaryHasInstance),
            writable: false, enumerable: false, configurable: false));

        ArrayPrototype = Builtins.ArrayPrototype.Create();
        ArrayPrototype.Prototype = ObjectPrototype;
        ArrayIterate = ArrayPrototype.TsClrGet(JSSymbol.Iterator.PropertyKey).AsObject();

        StringPrototype = Builtins.StringPrototype.Create();
        StringPrototype.Prototype = ObjectPrototype;

        NumberPrototype = new JSObject();
        NumberPrototype.Prototype = ObjectPrototype;
        BigIntPrototype = new JSObject { Prototype = ObjectPrototype };
    }

    private void InitializeGlobalObject()
    {
        GlobalObject = new JSObject
        {
            Prototype = ObjectPrototype
        };

        GlobalObject.TsClrSet("globalThis", JSValue.FromObject(GlobalObject));
        GlobalObject.TsClrSet("global", JSValue.FromObject(GlobalObject));

        // Function constructor — exposes Function.prototype for call/apply/bind
        var functionCtor = new JSNativeFunction((_, args) =>
        {
            // Function("body") and new Function("a", "b", "body") would compile source text at run time, which compiled code
            // cannot do. Say so, as a host that forbids it does (a content security policy), so that a library that probes for it
            // (zod does, and then checks without generating code) takes its other path.
            throw new JSEvalError("Code generation from strings is not supported by compiled code");
        }, "Function", 1) { Prototype = FunctionPrototype };
        functionCtor.TsClrSet("prototype", JSValue.FromObject(FunctionPrototype));
        FunctionPrototype.DefineOwnProperty("constructor",
            CilBinding.PropertyDescriptor.Data(JSValue.FromObject(functionCtor), writable: true, enumerable: false, configurable: true));
        GlobalObject.TsClrSet("Function", JSValue.FromObject(functionCtor));

        GeneratorFunctionPrototype = FunctionKindPrototype("GeneratorFunction", functionCtor);
        AsyncGeneratorFunctionPrototype = FunctionKindPrototype("AsyncGeneratorFunction", functionCtor);

        // Install attribute-driven global bindings
        // Static bindings (Math, JSON, global functions, encoding, navigator, etc.)
        JSBindingRegistry.InstallBuiltins(this);
        // Instance bindings (need dependencies)
        JSBindingRegistry.Install(this, new Globals.Console());
        JSBindingRegistry.Install(this, new WebApis.PerformanceBindings());

        // Map and Set iterate with entries() and values() respectively
        AliasSymbolIterator("Map", "entries");
        AliasSymbolIterator("Set", "values");
        var searchParams = GlobalObject.TsClrGet("URLSearchParams").TsClrGet("prototype").AsObject();
        searchParams.DefineMethod(JSSymbol.Iterator.PropertyKey, (thisArg, _) => Operations.JSRuntime.GetIterator(thisArg.TsClrGet("entries").Call(thisArg)), 0);
    }

    /// <summary>The prototype of a kind of function that has a constructor of its own, which is not a global (§27.4.3)</summary>
    private JSObject FunctionKindPrototype(string name, JSFunction functionConstructor)
    {
        var proto = new JSObject { Prototype = FunctionPrototype };
        var constructor = new JSNativeFunction((_, _) => throw new JSEvalError("Code generation from strings is not supported by compiled code"), name, 1)
        {
            Prototype = functionConstructor
        };
        constructor.DefineOwnProperty("prototype", PropertyDescriptor.Data(JSValue.FromObject(proto), writable: false, enumerable: false, configurable: false));
        proto.DefineOwnProperty("constructor", PropertyDescriptor.Data(JSValue.FromObject(constructor), writable: false, enumerable: false, configurable: true));
        proto.DefineOwnProperty(JSSymbol.ToStringTag.PropertyKey, PropertyDescriptor.Data(JSValue.FromString(name), writable: false, enumerable: false, configurable: true));
        return proto;
    }

    /// <summary>Gives the prototype of every global constructor its `constructor`, so that value.constructor.name says what a value is</summary>
    private void LinkConstructors()
    {
        foreach (var (name, global) in GlobalObject.OwnPropertyEntries().ToList())
        {
            if (global.Value is not { IsObject: true } value || value.AsObject() is not JSFunction constructor || constructor.FunctionName != name) continue;
            if (constructor.GetOwnPropertyDescriptor("prototype")?.Value is not { IsObject: true } prototype) continue;
            if (prototype.AsObject().GetOwnPropertyDescriptor("constructor") != null) continue;
            prototype.AsObject().DefineOwnProperty("constructor", PropertyDescriptor.Data(value, writable: true, enumerable: false, configurable: true));
        }
    }

    private void AliasSymbolIterator(string constructorName, string methodName)
    {
        var proto = GlobalObject.TsClrGet(constructorName).TsClrGet("prototype").AsObject() as JSObject;
        var method = proto!.TsClrGet(methodName);
        proto.DefineOwnProperty(CilBinding.JSSymbol.Iterator.PropertyKey,
            CilBinding.PropertyDescriptor.Data(method, writable: true, enumerable: false, configurable: true));
    }

    // All builtin constructors (Object, Array, Number, String, Boolean, Symbol, Promise,
    // TypedArrays, Proxy, RegExp, Iterator, Reflect) are auto-installed via ICreatePrototype.
    // [JSExport]-attributed types (Date, Map, Set, Error, WeakRef, etc.) are auto-installed
    // via JSBindingRegistry.InstallBuiltins().

    // Global functions (eval, isNaN, parseInt, encodeURI, etc.) are now
    // handled by Globals.GlobalFunctions binding class via InstallBuiltins().

    // Node waits 300 s for the headers of a response: a language model can take a while to answer
    private static readonly HttpClient SharedHttpClient = new() { Timeout = TimeSpan.FromSeconds(300) };

    private void InstallWebApis()
    {
        // FetchApi needs HttpClient injection — registered as instance binding
        JSBindingRegistry.Install(this, new WebApis.FetchApi(SharedHttpClient));

        // XHR needs HttpClient configured before auto-discovery
        WebApis.XmlHttpRequest.Configure(SharedHttpClient);

        // Auto-installed via [JSExport] in InstallBuiltins:
        // AbortController, AbortSignal, CompressionStream, DecompressionStream,
        // URL, URLSearchParams, ReadableStream, WritableStream, TransformStream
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

    public JSObject CreateObject(int propertyCapacity)
    {
        var obj = new JSObject(propertyCapacity)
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

    /// <summary>The array of an array literal: it keeps the elements, which are made for it</summary>
    public JSArray CreateArrayOwning(JSValue[] elements) => JSArray.Owning(elements, ArrayPrototype);

    public JSArray CreateArray(JSValue[] elements)
    {
        var arr = new JSArray((IEnumerable<JSValue>)elements)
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
