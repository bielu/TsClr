using System.Reflection;
using System.Runtime.CompilerServices;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.CilBinding;

/// <summary>MethodInfo.Invoke without the TargetInvocationException: what a bound method throws (a JSException from a
/// call such as AbortSignal.throwIfAborted()) reaches the compiled code's catch blocks and the promise machinery as itself.</summary>
internal static class MethodInvokeExtensions
{
    public static object? InvokeUnwrapped(this MethodBase method, object? target, object?[]? args) =>
        method.Invoke(target, BindingFlags.DoNotWrapExceptions, null, args, null);
}

/// <summary>
///   Scans for [JSExport]-attributed classes and installs them into the Realm.
///   [JSExport] on a class:
///   No name   → members installed on global object
///   "Name"    → named JS object (constructor if has public ctor, scope otherwise)
///   [JSExport] on a member:
///   Overrides the auto-generated JS name
///   Public members are exposed by default, camelCased. Use [JSIgnore] to hide.
/// </summary>
public static class JSBindingRegistry
{
    private static readonly Dictionary<Type, JSObject> PrototypeCache = new();
    
    /// <summary>
    /// For JSObject subclasses with [JSExport]: build a prototype with trampolines
    /// for public instance methods and set it as the object's prototype.
    /// This lets C# class declarations serve as the JS API definition —
    /// no manual DefineMethod calls needed.
    /// </summary>
    // Separate cache for JSObject subclass prototypes (different trampolines from Wrap/BuildPrototype)
    private static readonly Dictionary<Type, JSObject> JSObjectPrototypeCache = new();

    /// <summary>
    ///  Scan an assembly for all static [JSExport]-attributed classes and install them.
    /// </summary>
    public static void Install(Realm realm, Assembly assembly)
    {
        foreach (var type in assembly.GetTypes())
        {
            var attr = type.GetCustomAttribute<JSExportAttribute>();
            if (attr == null) continue;
            if (attr.Module != null) continue; // Skip module-scoped types — handled by InstallModules
            if (!type.IsAbstract || !type.IsSealed) continue; // static classes only for auto-scan
            InstallClass(realm, type, null);
        }
    }

    public static void Install(Realm realm, object instance) => InstallClass(realm, instance.GetType(), instance);
    public static void Install(Realm realm, Type type) => InstallClass(realm, type, null);

    /// <summary>
    ///  Install all [JSExport] types from the runtime assembly.
    /// </summary>
    public static void InstallBuiltins(Realm realm)
    {
        var assembly = typeof(JSBindingRegistry).Assembly;
        var iface = typeof(ICreatePrototype);

        foreach (var type in assembly.GetTypes())
        {
            // [JSExport] types — both static and non-static in one pass
            if (type.GetCustomAttribute<JSExportAttribute>() != null)
            {
                InstallClass(realm, type, null);
            }

            // ICreatePrototype implementations
            if (type is { IsAbstract: false, IsInterface: false } && iface.IsAssignableFrom(type))
            {
                var registerMethod = type.GetMethod("Register", BindingFlags.Public | BindingFlags.Static, [typeof(Realm)]);
                registerMethod?.Invoke(null, [realm]);
            }
        }
    }

    /// <summary>
    /// Scan an assembly for [JSPackage]-attributed classes and register them
    /// as importable modules with the ModuleResolver.
    ///
    /// Multiple classes with the same package name are merged into one module object.
    /// Static class → members are installed directly on the module.
    /// [JSExport("Name")] classes → installed as named constructors on the module.
    /// </summary>
    public static void InstallModules(Realm realm, ModuleResolver resolver, Assembly assembly)
    {
        // Group classes by Package property
        var packages = new Dictionary<string, List<Type>>();
        foreach (var type in assembly.GetTypes())
        {
            var export = type.GetCustomAttribute<JSExportAttribute>();
            if (export?.Module == null)
            {
                continue;
            }
            
            if (!packages.TryGetValue(export.Module, out var list))
            {
                list = []; packages[export.Module] = list;
            }
            
            list.Add(type);
        }

        var modules = new Dictionary<string, JSObject>();
        foreach (var (name, types) in packages)
        {
            var module = realm.CreateObject();

            foreach (var type in types)
            {
                var export = type.GetCustomAttribute<JSExportAttribute>();
                var jsName = export?.Name;
                var isStatic = type is { IsAbstract: true, IsSealed: true };

                if (isStatic)
                {
                    InstallMembersOnScope(module, type, instance: null);
                }
                else if (!string.IsNullOrEmpty(jsName))
                {
                    // Named class → create constructor and install on module
                    JSObject proto;
                    if (typeof(JSObject).IsAssignableFrom(type) && type != typeof(JSObject))
                    {
                        proto = BuildPrototypeForJSObjectType(type);
                        JSObjectPrototypeCache[type] = proto;
                    }
                    else
                    {
                        proto = BuildPrototype(realm, type);
                    }
                    
                    PrototypeCache[type] = proto;

                    var ctorInfo = type.GetConstructors(BindingFlags.Public | BindingFlags.Instance)
                        .OrderByDescending(c => c.GetParameters().Length)
                        .FirstOrDefault();

                    JSFunction ctor;
                    if (ctorInfo != null)
                    {
                        ctor = new JSFunction(
                            (_, args) => ConstructInstance(realm, proto, type, ctorInfo, args),
                            (args, _) => ConstructInstance(realm, proto, type, ctorInfo, args),
                            jsName, ctorInfo.GetParameters().Length);
                    }
                    else if (typeof(JSObject).IsAssignableFrom(type) && !type.IsAbstract)
                    {
                        var capturedType = type;
                        ctor = new JSFunction(
                            (_, args) => { var obj = (JSObject)Activator.CreateInstance(capturedType)!; obj.Prototype = proto; return JSValue.FromObject(obj); },
                            (args, _) => { var obj = (JSObject)Activator.CreateInstance(capturedType)!; obj.Prototype = proto; return JSValue.FromObject(obj); },
                            jsName, 0);
                    }
                    else
                    {
                        ctor = new JSFunction(
                            (_, _) => throw new JSTypeError($"{jsName} is not a constructor"),
                            jsName, 0);
                    }

                    ctor.TsClrSet("prototype", JSValue.FromObject(proto));

                    // Static methods → constructor statics
                    foreach (var sm in type.GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly))
                    {
                        if (sm.IsSpecialName) continue;
                        if (sm.GetCustomAttribute<JSIgnoreAttribute>() != null) continue;
                        ctor.DefineMethod(GetJSName(sm), BuildTrampoline(sm, null), sm.GetParameters().Length);
                    }

                    // Static properties → constructor properties
                    foreach (var sp in type.GetProperties(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly))
                    {
                        if (sp.GetCustomAttribute<JSIgnoreAttribute>() != null) continue;
                        ctor.TsClrSet(GetJSName(sp), ConvertToJSValue(sp.GetValue(null)));
                    }

                    // Self-reference: e.g. EventEmitter.EventEmitter = EventEmitter (Node.js convention)
                    ctor.TsClrSet(jsName, JSValue.FromObject(ctor));
                    module.TsClrSet(jsName, JSValue.FromObject(ctor));
                    module.TsClrSet("default", JSValue.FromObject(ctor));
                }
            }

            // If no default export was set (static-only modules), expose the module itself as default
            if (module.GetOwnPropertyDescriptor("default") == null)
            {
                module.TsClrSet("default", JSValue.FromObject(module));
            }

            // Copy all named exports onto the default export (Node.js convention:
            // require("stream").Readable, require("events").EventEmitter, etc.)
            var defaultVal = module.TsClrGet("default");
            if (defaultVal.IsObject)
            {
                var defaultObj = defaultVal.AsObject();
                foreach (var key in module.OwnPropertyKeys())
                {
                    if (key == "default")
                    {
                        continue;
                    }
                    
                    var existing = defaultObj.TsClrGet(key);
                    if (existing.IsNullOrUndefined)
                    {
                        defaultObj.TsClrSet(key, module.TsClrGet(key));
                    }
                }
            }

            resolver.RegisterNativeModule(name, module);
            resolver.RegisterNativeModule($"node:{name}", module);
            modules[name] = module;
        }

        // TODO: Find a better hook for this weird hack
        // Link sub-modules: fs.promises → fs/promises module
        if (modules.TryGetValue("fs", out var fsModule) && modules.TryGetValue("fs/promises", out var fspModule))
        {
            fsModule.TsClrSet("promises", JSValue.FromObject(fspModule));
        }
    }

    /// <summary>
    ///  Wrap a C# instance as a JSValue with its [JSExport] prototype.
    /// </summary>
    public static JSValue Wrap(Realm realm, object instance)
    {
        var type = instance.GetType();
        if (!PrototypeCache.TryGetValue(type, out var proto))
        {
            proto = BuildPrototype(realm, type);
            PrototypeCache[type] = proto;
        }

        var obj = realm.CreateObject();
        obj.Prototype = proto;
        obj.SetInternalSlot("[[Backing]]", instance);
        return JSValue.FromObject(obj);
    }

    private static void InstallClass(Realm realm, Type type, object? instance)
    {
        var attr = type.GetCustomAttribute<JSExportAttribute>();
        if (attr == null)
        {
            return;
        }

        var jsName = attr.Name;
        var isGlobal = string.IsNullOrEmpty(jsName);
        var isStaticClass = type is { IsAbstract: true, IsSealed: true };
        var asScope = attr.AsScope;

        if (isGlobal)
        {
            // No name → install members directly on global object
            InstallMembersOnScope(realm.GlobalObject, type, instance);
        }
        else if (asScope || isStaticClass)
        {
            // Explicit scope or static class → named scope object
            var target = ResolveOrCreateScope(realm, jsName!);
            InstallMembersOnScope(target, type, instance);
        }
        else if (!HasPublicConstructor(type) && HasInstanceMembers(type))
        {
            // No public constructor but has instance members → non-constructable object
            InstallAsObject(realm, type, jsName!);
        }
        else if (!HasPublicConstructor(type))
        {
            // No constructor, no instance members → pure static scope
            var target = ResolveOrCreateScope(realm, jsName!);
            InstallMembersOnScope(target, type, instance);
        }
        else
        {
            // Named class with public constructor → JS constructor + prototype
            InstallAsObject(realm, type, jsName!);
        }
    }

    /// <summary>
    /// Install public static members from a type onto a target JSObject.
    /// Used for adding statics to manually-created constructors.
    /// </summary>
    public static void InstallMembersOnTarget(JSObject target, Type type) =>
        InstallMembersOnScope(target, type, instance: null);

    /// <summary>
    /// Install public static methods with the prototype method signature
    /// (JSValue thisArg, JSValue[] args) → JSValue onto a prototype object.
    /// Methods are discovered by convention: public static, matching signature, not [JSIgnore].
    /// Names are auto-camelCased or overridden via [JSExport("name")].
    /// </summary>
    public static void InstallPrototypeMethods(JSObject proto, Type type)
    {
        foreach (var method in type.GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly))
        {
            if (method.IsSpecialName) continue;
            if (method.GetCustomAttribute<JSIgnoreAttribute>() != null) continue;
            if (method.ReturnType != typeof(JSValue)) continue;

            var parms = method.GetParameters();
            if (parms.Length != 2 || parms[0].ParameterType != typeof(JSValue) || parms[1].ParameterType != typeof(JSValue[])) continue;

            var attr = method.GetCustomAttribute<JSExportAttribute>();
            var jsName = attr?.Name is { Length: > 0 } ? attr.Name : ToCamelCase(method.Name);
            var length = attr?.ExpectedArgsLength >= 0 ? attr.ExpectedArgsLength : 0;

            var del = (Func<JSValue, JSValue[], JSValue>)Delegate.CreateDelegate(
                typeof(Func<JSValue, JSValue[], JSValue>), method);
            proto.DefineMethod(jsName, del, length);
        }
    }

    private static void InstallMembersOnScope(JSObject target, Type type, object? instance)
    {
        var bindingFlags = BindingFlags.Public | BindingFlags.DeclaredOnly
                                               | (instance != null ? BindingFlags.Instance : BindingFlags.Static);

        foreach (var method in type.GetMethods(bindingFlags))
        {
            if (method.IsSpecialName) continue;
            if (method.GetCustomAttribute<JSIgnoreAttribute>() != null) continue;
            var jsName = GetJSName(method);
            var trampoline = BuildTrampoline(method, instance);
            target.DefineMethod(jsName, trampoline, method.GetParameters().Length);
        }

        foreach (var prop in type.GetProperties(bindingFlags))
        {
            if (prop.GetCustomAttribute<JSIgnoreAttribute>() != null) continue;
            var jsName = GetJSName(prop);
            var value = ConvertToJSValue(prop.GetValue(instance));
            // Read-only C# properties (no setter) → non-writable JS property
            if (prop.GetSetMethod() == null)
                target.DefineOwnProperty(jsName, PropertyDescriptor.Data(value, writable: false, enumerable: false, configurable: false));
            else
                target.TsClrSet(jsName, value);
        }

        foreach (var field in type.GetFields(bindingFlags))
        {
            if (field.GetCustomAttribute<JSIgnoreAttribute>() != null) continue;
            target.TsClrSet(GetJSName(field), ConvertToJSValue(field.GetValue(instance)));
        }
    }

    private static void InstallAsObject(Realm realm, Type type, string jsName)
    {
        // For types that extend JSObject, use the direct prototype (no [[Backing]] indirection)
        JSObject proto;
        if (typeof(JSObject).IsAssignableFrom(type) && type != typeof(JSObject))
        {
            proto = PrototypeOfJSObjectType(type);
            JSObjectPrototypeCache[type] = proto;
            // Also store in main cache so constructor.prototype resolves correctly
            PrototypeCache[type] = proto;
        }
        else
        {
            proto = BuildPrototype(realm, type);
            PrototypeCache[type] = proto;
        }

        var constructorInfo = type.GetConstructors(BindingFlags.Public | BindingFlags.Instance)
            .OrderByDescending(c => c.GetParameters().Length)
            .FirstOrDefault();

        JSFunction ctor;
        if (constructorInfo != null)
        {
            ctor = new JSFunction(
                (_, args) => ConstructInstance(realm, proto, type, constructorInfo, args),
                (args, _) => ConstructInstance(realm, proto, type, constructorInfo, args),
                jsName, constructorInfo.GetParameters().Length);
        }
        else if (typeof(JSObject).IsAssignableFrom(type) && !type.IsAbstract)
        {
            // JSObject subclass with inherited parameterless constructor
            var capturedType = type;
            ctor = new JSFunction(
                (_, args) => { var obj = (JSObject)Activator.CreateInstance(capturedType)!; obj.Prototype = proto; return JSValue.FromObject(obj); },
                (args, _) => { var obj = (JSObject)Activator.CreateInstance(capturedType)!; obj.Prototype = proto; return JSValue.FromObject(obj); },
                jsName, 0);
        }
        else
        {
            ctor = new JSFunction(
                (_, _) => throw new JSTypeError($"{jsName} is not a constructor"),
                jsName);
        }

        ctor.TsClrSet("prototype", JSValue.FromObject(proto));

        // Static methods → constructor statics
        foreach (var sm in type.GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly))
        {
            if (sm.IsSpecialName) continue;
            if (sm.GetCustomAttribute<JSIgnoreAttribute>() != null) continue;
            ctor.DefineMethod(GetJSName(sm), BuildTrampoline(sm, null), sm.GetParameters().Length);
        }

        // Static properties → constructor properties
        foreach (var sp in type.GetProperties(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly))
        {
            if (sp.GetCustomAttribute<JSIgnoreAttribute>() != null) continue;
            ctor.TsClrSet(GetJSName(sp), ConvertToJSValue(sp.GetValue(null)));
        }

        realm.GlobalObject.TsClrSet(jsName, JSValue.FromObject(ctor));
    }

    /// <summary>
    /// Auto-install prototype for [JSExport] JSObject subclasses.
    /// Called from JSValue.FromObject when wrapping C# objects.
    /// </summary>
    public static void TryInstallPrototype(JSObject obj)
    {
        var type = obj.GetType();
        if (type.GetCustomAttribute<JSExportAttribute>() != null)
            InstallPrototypeForJSObject(obj, type);
    }

    private static void InstallPrototypeForJSObject(JSObject obj, Type type)
    {
        if (!JSObjectPrototypeCache.TryGetValue(type, out var proto))
        {
            proto = BuildPrototypeForJSObjectType(type);
            JSObjectPrototypeCache[type] = proto;
        }
        obj.Prototype = proto;
    }

    private static JSObject PrototypeOfJSObjectType(Type type)
    {
        // One per type and realm: a type that another one extends may already have it (AbortSignal before EventTarget)
        if (PrototypeCache.TryGetValue(type, out var cached))
        {
            var root = cached;
            while (root.Prototype is { } next) root = next;
            if (root == Realm.Current?.ObjectPrototype) return cached;
        }
        return PrototypeCache[type] = BuildPrototypeForJSObjectType(type);
    }

    private static JSObject BuildPrototypeForJSObjectType(Type type)
    {
        var proto = new JSObject();

        // Chain to parent prototype if parent also has [JSExport]
        var baseType = type.BaseType;
        if (baseType != null && baseType != typeof(JSObject) && baseType != typeof(object))
        {
            if (baseType.GetCustomAttribute<JSExportAttribute>() != null)
            {
                proto.Prototype = PrototypeOfJSObjectType(baseType);
            }
        }

        // Ensure Object.prototype is in the chain (provides toString, valueOf, etc.)
        if (proto.Prototype == null)
        {
            proto.Prototype = Realm.Current?.ObjectPrototype;
        }

        // Install trampolines for all public instance methods
        foreach (var method in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
        {
            if (method.IsSpecialName) continue;
            if (method.GetCustomAttribute<JSIgnoreAttribute>() != null) continue;
            if (method.DeclaringType == typeof(JSObject)) continue; // skip base JSObject methods

            var jsName = GetJSName(method);
            var invoker = BuildInstanceInvokerForJSObject(method);
            proto.DefineMethod(jsName, invoker, method.GetParameters().Length);
        }

        // An error's prototype: name and message as writable data properties (a class that extends it sets them), and a
        // toString that reads them from this
        if (typeof(Builtins.Error).IsAssignableFrom(type))
        {
            var errorName = type.GetCustomAttribute<JSExportAttribute>()?.Name ?? "Error";
            proto.DefineOwnProperty("name", PropertyDescriptor.Data(JSValue.FromString(errorName), writable: true, enumerable: false, configurable: true));
            proto.DefineOwnProperty("message", PropertyDescriptor.Data(JSValue.FromString(""), writable: true, enumerable: false, configurable: true));
            if (type == typeof(Builtins.Error)) proto.DefineMethod("toString", Builtins.Error.ToStringOf, 0);
        }

        // Install property getters
        foreach (var prop in type.GetProperties(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
        {
            if (prop.GetCustomAttribute<JSIgnoreAttribute>() != null) continue;
            if (prop.DeclaringType == typeof(JSObject)) continue;
            if (!prop.CanRead) continue;

            var jsName = GetJSName(prop);
            var capturedProp = prop;
            proto.DefineOwnProperty(jsName, new PropertyDescriptor
            {
                Getter = new JSNativeFunction((thisArg, _) =>
                {
                    if (!thisArg.IsObject) return JSValue.Undefined;
                    var self = thisArg.AsObject();
                    try { return ConvertToJSValue(capturedProp.GetValue(self)); }
                    catch { return JSValue.Undefined; }
                }, $"get {jsName}"),
                Enumerable = true,
                Configurable = true,
            });
        }

        return proto;
    }

    /// <summary>
    /// Build an invoker for a method on a JSObject subclass.
    /// The thisArg IS the instance (no [[Backing]] indirection needed).
    /// Falls back to [[Backing]] slot if thisArg is not the expected type
    /// (e.g., when methods are mixed into a different object type via mixin).
    /// </summary>
    private static Func<JSValue, JSValue[], JSValue> BuildInstanceInvokerForJSObject(MethodInfo method)
    {
        var parameters = method.GetParameters();
        var returnType = method.ReturnType;
        var declaringType = method.DeclaringType!;

        // Resolve the correct target object for method invocation
        object? ResolveTarget(JSValue thisArg)
        {
            if (!thisArg.IsObject) return null;
            var obj = thisArg.AsObject();
            // Direct match: the object IS the right type
            if (declaringType.IsInstanceOfType(obj)) return obj;
            // Fallback: check [[Backing]] slot (for wrapped objects or mixin scenarios)
            return obj.GetInternalSlot<object>("[[Backing]]");
        }

        // Fast path: single JSValue[] param
        if (parameters.Length == 1 && parameters[0].ParameterType == typeof(JSValue[]))
        {
            if (returnType == typeof(JSValue))
                return (thisArg, args) => { var t = ResolveTarget(thisArg); return t != null ? (JSValue)method.InvokeUnwrapped(t, [args])! : JSValue.Undefined; };
            if (returnType == typeof(bool))
                return (thisArg, args) => { var t = ResolveTarget(thisArg); return t != null ? JSValue.FromBool((bool)method.InvokeUnwrapped(t, [args])!) : JSValue.False; };
            if (returnType == typeof(void))
                return (thisArg, args) => { var t = ResolveTarget(thisArg); if (t != null) method.InvokeUnwrapped(t, [args]); return JSValue.Undefined; };
            return (thisArg, args) => { var t = ResolveTarget(thisArg); return t != null ? ConvertToJSValue(method.InvokeUnwrapped(t, [args])) : JSValue.Undefined; };
        }

        // General fallback — convert each parameter
        return (thisArg, args) =>
        {
            var t = ResolveTarget(thisArg);
            if (t == null) return JSValue.Undefined;
            var nativeArgs = new object?[parameters.Length];
            for (var i = 0; i < parameters.Length; i++)
            {
                var jsArg = i < args.Length ? args[i] : JSValue.Undefined;
                nativeArgs[i] = ConvertFromJSValue(jsArg, parameters[i].ParameterType, args, i);
            }
            var result = method.InvokeUnwrapped(t, nativeArgs);
            return ConvertToJSValue(result);
        };
    }

    private static JSObject BuildPrototype(Realm realm, Type type)
    {
        var proto = realm.CreateObject();

        // Prototype inheritance: if the base class also has [JSExport], chain the prototypes
        var baseType = type.BaseType;
        if (baseType != null && baseType != typeof(object) && baseType.GetCustomAttribute<JSExportAttribute>() != null)
        {
            if (!PrototypeCache.TryGetValue(baseType, out var baseProto))
            {
                baseProto = BuildPrototype(realm, baseType);
                PrototypeCache[baseType] = baseProto;
            }
            proto.Prototype = baseProto;
        }

        foreach (var method in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
        {
            if (method.IsSpecialName) continue;
            if (method.GetCustomAttribute<JSIgnoreAttribute>() != null) continue;
            var jsName = GetJSName(method);
            var invoker = BuildInstanceInvoker(method);
            proto.DefineMethod(jsName, (thisArg, args) =>
            {
                if (!thisArg.IsObject) return JSValue.Undefined;
                var backing = thisArg.AsObject().GetInternalSlot<object>("[[Backing]]");
                return backing != null ? invoker(backing, args) : JSValue.Undefined;
            }, method.GetParameters().Length);
        }

        foreach (var prop in
                 type.GetProperties(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
        {
            if (prop.GetCustomAttribute<JSIgnoreAttribute>() != null) continue;
            var jsName = GetJSName(prop);
            var capturedProp = prop;
            proto.DefineOwnProperty(jsName, new PropertyDescriptor
            {
                Getter = new JSFunction((thisArg, _) =>
                    {
                        if (thisArg.Type != JSType.Object) return JSValue.Undefined;
                        var receiver = thisArg.AsObject();
                        // As for methods: a JSObject subclass is its own target, others are wrapped
                        var target = capturedProp.DeclaringType!.IsInstanceOfType(receiver)
                            ? receiver : receiver.GetInternalSlot<object>("[[Backing]]");
                        return target != null ? ConvertToJSValue(capturedProp.GetValue(target)) : JSValue.Undefined;
                    }, $"get {jsName}"),
                Enumerable = true,
                Configurable = true
            });
        }

        return proto;
    }

    private static JSValue ConstructInstance(Realm realm, JSObject proto, Type type,
        ConstructorInfo constructorInfo, JSValue[] args)
    {
        var parameters = constructorInfo.GetParameters();
        var nativeArgs = new object?[parameters.Length];
        for (var i = 0; i < parameters.Length; i++)
        {
            var jsArg = i < args.Length ? args[i] : JSValue.Undefined;
            nativeArgs[i] = ConvertFromJSValue(jsArg, parameters[i].ParameterType, args, i);
        }

        // A constructor that throws a JS error (new URL("bad")) arrives wrapped by reflection; the script has to see the error itself
        object backing;
        try
        {
            backing = constructorInfo.Invoke(nativeArgs);
        }
        catch (System.Reflection.TargetInvocationException e) when (e.InnerException is JSException inner)
        {
            System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(inner).Throw();
            throw;
        }

        // JSObject subclasses ARE the JS object — no wrapper needed
        if (backing is JSObject jsObj)
        {
            jsObj.Prototype = proto;
            return JSValue.FromObject(jsObj);
        }

        // Non-JSObject types need a wrapper with [[Backing]] slot
        var obj = realm.CreateObject();
        obj.Prototype = proto;
        obj.SetInternalSlot("[[Backing]]", backing);
        return JSValue.FromObject(obj);
    }

    /// <summary>
    /// Build an optimized invoker for instance methods.
    /// Returns a Func that takes the backing instance + JS args and returns JSValue.
    /// Uses expression trees for the most common signatures to avoid method.InvokeUnwrapped().
    /// </summary>
    private static Func<object, JSValue[], JSValue> BuildInstanceInvoker(MethodInfo method)
    {
        var parameters = method.GetParameters();
        var returnType = method.ReturnType;
        var declaringType = method.DeclaringType!;

        // Fast path: single JSValue[] param (most common binding signature)
        if (parameters.Length == 1 && parameters[0].ParameterType == typeof(JSValue[]))
        {
            if (returnType == typeof(JSValue))
            {
                return (instance, args) =>
                {
                    var fn = (Func<JSValue[], JSValue>)Delegate.CreateDelegate(
                        typeof(Func<JSValue[], JSValue>), instance, method);
                    return fn(args);
                };
                // Note: delegate created per-call but avoids full reflection.
                // TODO: cache delegates per (type, method) for repeated calls.
            }

            if (returnType == typeof(bool))
                return (instance, args) =>
                    JSValue.FromBool((bool)method.InvokeUnwrapped(instance, [args])!);

            if (returnType == typeof(void))
                return (instance, args) => { method.InvokeUnwrapped(instance, [args]); return JSValue.Undefined; };

            // Return type is a [JSExport] class (Map.set returns Map, etc.)
            if (returnType.GetCustomAttribute<JSExportAttribute>() != null)
                return (instance, args) => Wrap(Realm.Current, method.InvokeUnwrapped(instance, [args])!);
        }

        // Fast path: no params
        if (parameters.Length == 0)
        {
            if (returnType == typeof(JSValue))
                return (instance, _) => (JSValue)method.InvokeUnwrapped(instance, null)!;
            if (returnType == typeof(int))
                return (instance, _) => JSValue.FromDouble((int)method.InvokeUnwrapped(instance, null)!);
            if (returnType == typeof(double))
                return (instance, _) => JSValue.FromDouble((double)method.InvokeUnwrapped(instance, null)!);
            if (returnType == typeof(string))
                return (instance, _) => JSValue.FromString((string)method.InvokeUnwrapped(instance, null)!);
            if (returnType == typeof(bool))
                return (instance, _) => JSValue.FromBool((bool)method.InvokeUnwrapped(instance, null)!);
        }

        // General fallback
        return (instance, args) =>
        {
            var nativeArgs = new object?[parameters.Length];
            for (var i = 0; i < parameters.Length; i++)
            {
                var jsArg = i < args.Length ? args[i] : JSValue.Undefined;
                nativeArgs[i] = ConvertFromJSValue(jsArg, parameters[i].ParameterType, args, i);
            }
            var result = method.InvokeUnwrapped(instance, nativeArgs);
            return ConvertToJSValue(result);
        };
    }

    // === Helpers ===

    private static string GetJSName(MemberInfo member)
    {
        var attr = member.GetCustomAttribute<JSExportAttribute>();
        if (attr?.Name is { Length: > 0 }) return attr.Name;
        return ToCamelCase(member.Name);
    }

    private static bool HasPublicConstructor(Type type)
    {
        // Check declared constructors first
        if (type.GetConstructors(BindingFlags.Public | BindingFlags.Instance).Length > 0)
            return true;
        // For JSObject subclasses, the inherited parameterless constructor counts
        if (typeof(JSObject).IsAssignableFrom(type) && type is { IsAbstract: false, IsNested: false })
            return true;
        return false;
    }

    private static bool HasInstanceMembers(Type type)
    {
        return type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                   .Any(m => !m.IsSpecialName && m.GetCustomAttribute<JSIgnoreAttribute>() == null)
               || type.GetProperties(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                   .Any(p => p.GetCustomAttribute<JSIgnoreAttribute>() == null);
    }

    private static JSObject ResolveOrCreateScope(Realm realm, string name)
    {
        var existing = realm.GlobalObject.TsClrGet(name);
        if (existing.Type == JSType.Object) return existing.AsObject();
        var obj = realm.CreateObject();
        realm.GlobalObject.TsClrSet(name, JSValue.FromObject(obj));
        return obj;
    }

    // === Trampolines ===

    private static Func<JSValue, JSValue[], JSValue> BuildTrampoline(MethodInfo method, object? instance)
    {
        var parameters = method.GetParameters();
        var returnType = method.ReturnType;

        if (method.IsStatic) return BuildStaticTrampoline(method, parameters, returnType);

        return (thisArg, args) =>
        {
            var nativeArgs = new object?[parameters.Length];
            for (var i = 0; i < parameters.Length; i++)
            {
                var jsArg = i < args.Length ? args[i] : JSValue.Undefined;
                nativeArgs[i] = ConvertFromJSValue(jsArg, parameters[i].ParameterType, args, i);
            }

            var result = method.InvokeUnwrapped(instance, nativeArgs);
            return ConvertToJSValue(result);
        };
    }

    private static Func<JSValue, JSValue[], JSValue> BuildStaticTrampoline(
        MethodInfo method, ParameterInfo[] parameters, Type returnType)
    {
        // Fast path: no params
        if (parameters.Length == 0)
        {
            if (returnType == typeof(double))
            {
                var fn = (Func<double>)Delegate.CreateDelegate(typeof(Func<double>), method);
                return (_, __) => JSValue.FromDouble(fn());
            }

            if (returnType == typeof(string))
            {
                var fn = (Func<string>)Delegate.CreateDelegate(typeof(Func<string>), method);
                return (_, __) => JSValue.FromString(fn());
            }

            if (returnType == typeof(void))
            {
                var fn = (Action)Delegate.CreateDelegate(typeof(Action), method);
                return (_, __) =>
                {
                    fn();
                    return JSValue.Undefined;
                };
            }
        }

        // Fast path: single double param
        if (parameters.Length == 1 && parameters[0].ParameterType == typeof(double))
        {
            if (returnType == typeof(double))
            {
                var fn = (Func<double, double>)Delegate.CreateDelegate(typeof(Func<double, double>), method);
                return (_, args) => JSValue.FromDouble(fn(args.Length > 0 ? args[0].ToNumber() : double.NaN));
            }

            if (returnType == typeof(bool))
            {
                var fn = (Func<double, bool>)Delegate.CreateDelegate(typeof(Func<double, bool>), method);
                return (_, args) => JSValue.FromBool(fn(args.Length > 0 ? args[0].ToNumber() : double.NaN));
            }

            if (returnType == typeof(void))
            {
                var fn = (Action<double>)Delegate.CreateDelegate(typeof(Action<double>), method);
                return (_, args) =>
                {
                    fn(args.Length > 0 ? args[0].ToNumber() : 0);
                    return JSValue.Undefined;
                };
            }
        }

        // Fast path: two double params
        if (parameters.Length == 2 && parameters[0].ParameterType == typeof(double) &&
            parameters[1].ParameterType == typeof(double))
            if (returnType == typeof(double))
            {
                var fn = (Func<double, double, double>)Delegate.CreateDelegate(typeof(Func<double, double, double>),
                    method);
                return (_, args) => JSValue.FromDouble(fn(args.Length > 0 ? args[0].ToNumber() : double.NaN,
                    args.Length > 1 ? args[1].ToNumber() : double.NaN));
            }

        // Fast path: single string param
        if (parameters.Length == 1 && parameters[0].ParameterType == typeof(string))
        {
            if (returnType == typeof(JSValue))
            {
                var fn = (Func<string, JSValue>)Delegate.CreateDelegate(typeof(Func<string, JSValue>), method);
                return (_, args) => fn(args.Length > 0 ? args[0].ToStringJS() : "undefined");
            }

            if (returnType == typeof(string))
            {
                var fn = (Func<string, string>)Delegate.CreateDelegate(typeof(Func<string, string>), method);
                return (_, args) => JSValue.FromString(fn(args.Length > 0 ? args[0].ToStringJS() : "undefined"));
            }

            if (returnType == typeof(double))
            {
                var fn = (Func<string, double>)Delegate.CreateDelegate(typeof(Func<string, double>), method);
                return (_, args) => JSValue.FromDouble(fn(args.Length > 0 ? args[0].ToStringJS() : "undefined"));
            }
        }

        // Fast path: single JSValue[] param (variadic) — most common binding signature
        if (parameters.Length == 1 && parameters[0].ParameterType == typeof(JSValue[]))
        {
            if (returnType == typeof(JSValue))
            {
                var fn = (Func<JSValue[], JSValue>)Delegate.CreateDelegate(typeof(Func<JSValue[], JSValue>), method);
                return (_, args) => fn(args);
            }

            if (returnType == typeof(double))
            {
                var fn = (Func<JSValue[], double>)Delegate.CreateDelegate(typeof(Func<JSValue[], double>), method);
                return (_, args) => JSValue.FromDouble(fn(args));
            }

            if (returnType == typeof(bool))
            {
                var fn = (Func<JSValue[], bool>)Delegate.CreateDelegate(typeof(Func<JSValue[], bool>), method);
                return (_, args) => JSValue.FromBool(fn(args));
            }

            if (returnType == typeof(void))
            {
                var fn = (Action<JSValue[]>)Delegate.CreateDelegate(typeof(Action<JSValue[]>), method);
                return (_, args) =>
                {
                    fn(args);
                    return JSValue.Undefined;
                };
            }
        }

        // Fast path: no params → JSValue
        if (parameters.Length == 0 && returnType == typeof(JSValue))
        {
            var fn = (Func<JSValue>)Delegate.CreateDelegate(typeof(Func<JSValue>), method);
            return (_, __) => fn();
        }

        // Fast path: single JSValue param → JSValue
        if (parameters.Length == 1 && parameters[0].ParameterType == typeof(JSValue) && returnType == typeof(JSValue))
        {
            var fn = (Func<JSValue, JSValue>)Delegate.CreateDelegate(typeof(Func<JSValue, JSValue>), method);
            return (_, args) => fn(args.Length > 0 ? args[0] : JSValue.Undefined);
        }

        // Fast path: single string param → bool
        if (parameters.Length == 1 && parameters[0].ParameterType == typeof(string) && returnType == typeof(bool))
        {
            var fn = (Func<string, bool>)Delegate.CreateDelegate(typeof(Func<string, bool>), method);
            return (_, args) => JSValue.FromBool(fn(args.Length > 0 ? args[0].ToStringJS() : "undefined"));
        }

        // Fast path: single string param → void
        if (parameters.Length == 1 && parameters[0].ParameterType == typeof(string) && returnType == typeof(void))
        {
            var fn = (Action<string>)Delegate.CreateDelegate(typeof(Action<string>), method);
            return (_, args) => { fn(args.Length > 0 ? args[0].ToStringJS() : "undefined"); return JSValue.Undefined; };
        }

        // Fast path: two string params → string
        if (parameters.Length == 2 && parameters[0].ParameterType == typeof(string) &&
            parameters[1].ParameterType == typeof(string) && returnType == typeof(string))
        {
            var fn = (Func<string, string, string>)Delegate.CreateDelegate(typeof(Func<string, string, string>), method);
            return (_, args) => JSValue.FromString(fn(
                args.Length > 0 ? args[0].ToStringJS() : "undefined",
                args.Length > 1 ? args[1].ToStringJS() : "undefined"));
        }

        // Fast path: double, double → bool
        if (parameters.Length == 2 && parameters[0].ParameterType == typeof(double) &&
            parameters[1].ParameterType == typeof(double) && returnType == typeof(bool))
        {
            var fn = (Func<double, double, bool>)Delegate.CreateDelegate(typeof(Func<double, double, bool>), method);
            return (_, args) => JSValue.FromBool(fn(
                args.Length > 0 ? args[0].ToNumber() : double.NaN,
                args.Length > 1 ? args[1].ToNumber() : double.NaN));
        }

        // General fallback — still uses method.Invoke but avoids ConvertToJSValue for known return types
        return (thisArg, args) =>
        {
            var nativeArgs = new object?[parameters.Length];
            for (var i = 0; i < parameters.Length; i++)
            {
                var jsArg = i < args.Length ? args[i] : JSValue.Undefined;
                nativeArgs[i] = ConvertFromJSValue(jsArg, parameters[i].ParameterType, args, i);
            }

            var result = method.InvokeUnwrapped(null, nativeArgs);
            return ConvertToJSValue(result);
        };
    }

    // === Type Conversion ===

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    private static object? ConvertFromJSValue(JSValue value, Type targetType, JSValue[] allArgs, int index)
    {
        if (targetType == typeof(JSValue)) return value;
        if (targetType == typeof(double)) return value.ToNumber();
        if (targetType == typeof(int)) return (int)value.ToNumber();
        if (targetType == typeof(string)) return value.ToStringJS();
        if (targetType == typeof(bool)) return value.ToBoolean();
        if (targetType == typeof(JSObject))
            return value.Type == JSType.Object ? value.AsObject() : null;
        if (targetType == typeof(JSValue[]))
        {
            var rest = new JSValue[allArgs.Length - index];
            Array.Copy(allArgs, index, rest, 0, rest.Length);
            return rest;
        }

        return value;
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    internal static JSValue ConvertToJSValue(object? value)
    {
        if (value == null) return JSValue.Undefined;
        if (value is JSValue jsv) return jsv;
        if (value is double d) return JSValue.FromDouble(d);
        if (value is int i) return JSValue.FromDouble(i);
        if (value is long l) return JSValue.FromDouble(l);
        if (value is float f) return JSValue.FromDouble(f);
        if (value is string s) return JSValue.FromString(s);
        if (value is bool b) return JSValue.FromBool(b);
        if (value is JSObject obj) return JSValue.FromObject(obj);

        // Auto-wrap [JSExport]-attributed C# instances that DON'T extend JSObject
        var type = value.GetType();
        if (type.GetCustomAttribute<JSExportAttribute>() != null)
            return Wrap(Realm.Current, value);

        return JSValue.Undefined;
    }

    private static string ToCamelCase(string name)
    {
        if (string.IsNullOrEmpty(name)) return name;
        return char.ToLowerInvariant(name[0]) + name[1..];
    }
}