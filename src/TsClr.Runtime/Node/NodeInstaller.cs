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
        // Auto-discover [JSExport(Module = "...")] classes and register as modules
        // Handles: fs, fs/promises, path, os, crypto, events
        JSBindingRegistry.InstallModules(realm, resolver, typeof(NodeInstaller).Assembly);

        // Modules that still use old-style Create()
        resolver.RegisterNativeModule("url", UrlModule.Create());
        resolver.RegisterNativeModule("node:url", UrlModule.Create());

        resolver.RegisterNativeModule("util", UtilModule.Create());
        resolver.RegisterNativeModule("node:util", UtilModule.Create());
    }

    /// <summary>
    /// Create a JSObject module from a binding class.
    /// All public static members are exposed by default (convention-based).
    /// </summary>
    private static JSObject CreateModuleFromBindings(Realm realm, Type bindingType)
    {
        var module = realm.CreateObject();

        foreach (var method in bindingType.GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly))
        {
            if (method.IsSpecialName) continue;
            if (method.GetCustomAttribute<JSIgnoreAttribute>() != null) continue;
            var alias = method.GetCustomAttribute<JSExportAttribute>();
            var name = alias?.Name is { Length: > 0 } n ? n : ToCamelCase(method.Name);
            var trampoline = BuildSimpleTrampoline(method);
            module.DefineMethod(name, trampoline, method.GetParameters().Length);
        }

        foreach (var prop in bindingType.GetProperties(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly))
        {
            if (prop.GetCustomAttribute<JSIgnoreAttribute>() != null) continue;
            var alias = prop.GetCustomAttribute<JSExportAttribute>();
            var name = alias?.Name is { Length: > 0 } n ? n : ToCamelCase(prop.Name);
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

    private static JSValue ConvertToJSValue(object? value) =>
        JSBindingRegistry.ConvertToJSValue(value);

    private static string ToCamelCase(string name) =>
        string.IsNullOrEmpty(name) ? name : char.ToLowerInvariant(name[0]) + name[1..];
}
