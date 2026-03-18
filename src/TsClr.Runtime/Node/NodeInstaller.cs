using System.Reflection;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Globals;
using TsClr.Runtime.Modules;

namespace TsClr.Runtime.Node;

/// <summary>
/// Installs Node.js built-in modules and globals into the runtime.
/// Uses binding classes where available, falls back to old-style modules for complex APIs.
/// </summary>
public static class NodeInstaller
{
    public static void Install(Realm realm, ModuleResolver resolver)
    {
        // Modules using binding classes (registered as importable modules)
        var pathModule = CreateModuleFromBindings(realm, typeof(PathBindings));
        resolver.RegisterNativeModule("path", pathModule);
        resolver.RegisterNativeModule("node:path", pathModule);

        var osModule = CreateModuleFromBindings(realm, typeof(OsBindings));
        resolver.RegisterNativeModule("os", osModule);
        resolver.RegisterNativeModule("node:os", osModule);

        // Modules that are too complex for the binding pattern
        resolver.RegisterNativeModule("fs", FsModule.Create(realm));
        resolver.RegisterNativeModule("node:fs", FsModule.Create(realm));
        resolver.RegisterNativeModule("fs/promises", FsPromisesModule.Create(realm));
        resolver.RegisterNativeModule("node:fs/promises", FsPromisesModule.Create(realm));

        resolver.RegisterNativeModule("url", UrlModule.Create());
        resolver.RegisterNativeModule("node:url", UrlModule.Create());

        resolver.RegisterNativeModule("events", EventsModule.Create(realm));
        resolver.RegisterNativeModule("node:events", EventsModule.Create(realm));

        resolver.RegisterNativeModule("util", UtilModule.Create());
        resolver.RegisterNativeModule("node:util", UtilModule.Create());

        resolver.RegisterNativeModule("crypto", CryptoModule.Create());
        resolver.RegisterNativeModule("node:crypto", CryptoModule.Create());

        // Node.js globals — process uses binding, Buffer stays old-style
        JSBindingRegistry.Install(realm, typeof(ProcessBindings));
        BufferGlobal.Install(realm);
    }

    /// <summary>
    /// Create a JSObject module from a static binding class.
    /// Installs [JSExport] methods and [JSProperty] fields onto a fresh object.
    /// </summary>
    private static JSObject CreateModuleFromBindings(Realm realm, Type bindingType)
    {
        var module = realm.CreateObject();
        // Use the registry to install onto this object instead of the global scope
        foreach (var method in bindingType.GetMethods(System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static))
        {
            var export = method.GetCustomAttribute<JSExportAttribute>();
            if (export == null) continue;
            var name = export.Name ?? char.ToLowerInvariant(method.Name[0]) + method.Name[1..];
            // Build trampoline inline (simplified — delegate to registry for complex cases)
            var trampoline = BuildSimpleTrampoline(method);
            module.DefineMethod(name, trampoline, method.GetParameters().Length);
        }

        foreach (var prop in bindingType.GetProperties(System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static))
        {
            var attr = prop.GetCustomAttribute<JSPropertyAttribute>();
            if (attr == null) continue;
            var name = attr.Name ?? char.ToLowerInvariant(prop.Name[0]) + prop.Name[1..];
            var value = prop.GetValue(null);
            module.Set(name, ConvertToJSValue(value));
        }

        return module;
    }

    private static Func<JSValue, JSValue[], JSValue> BuildSimpleTrampoline(System.Reflection.MethodInfo method)
    {
        var parameters = method.GetParameters();
        return (thisArg, args) =>
        {
            var nativeArgs = new object?[parameters.Length];
            for (int i = 0; i < parameters.Length; i++)
            {
                var pType = parameters[i].ParameterType;
                var jsArg = i < args.Length ? args[i] : JSValue.Undefined;
                nativeArgs[i] = pType == typeof(JSValue) ? jsArg
                    : pType == typeof(double) ? jsArg.ToNumber()
                    : pType == typeof(string) ? jsArg.ToStringJS()
                    : pType == typeof(bool) ? jsArg.ToBoolean()
                    : pType == typeof(JSValue[]) ? args[i..]
                    : (object)jsArg;
            }
            var result = method.Invoke(null, nativeArgs);
            return ConvertToJSValue(result);
        };
    }

    private static JSValue ConvertToJSValue(object? value) => value switch
    {
        null => JSValue.Undefined,
        JSValue jsv => jsv,
        double d => JSValue.FromDouble(d),
        int i => JSValue.FromDouble(i),
        string s => JSValue.FromString(s),
        bool b => JSValue.FromBool(b),
        JSObject obj => JSValue.FromObject(obj),
        _ => JSValue.Undefined
    };
}
