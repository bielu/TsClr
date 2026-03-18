using System.Reflection;
using System.Runtime.CompilerServices;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Globals;

/// <summary>
/// Scans assemblies for [JSScope]/[JSExport] attributed classes and installs
/// them into the Realm's global object (or nested scope objects).
///
/// Replaces manual DefineMethod lambda boilerplate with declarative attributes.
/// Builds optimized trampolines that minimize boxing for common signatures.
/// </summary>
public static class JSBindingRegistry
{
    /// <summary>
    /// Scan an assembly for all [JSScope]-attributed classes and install them.
    /// </summary>
    public static void Install(Realm realm, Assembly assembly)
    {
        foreach (var type in assembly.GetTypes())
        {
            var scope = type.GetCustomAttribute<JSScopeAttribute>();
            if (scope == null) continue;
            // Only auto-install static types — instance types need manual registration
            if (!type.IsAbstract || !type.IsSealed) continue; // static classes are abstract+sealed
            var target = ResolveScope(realm, scope.Scope);
            InstallType(target, type, instance: null);
        }
    }

    /// <summary>
    /// Install a single [JSScope]-attributed static type.
    /// </summary>
    public static void Install(Realm realm, Type type)
    {
        var scope = type.GetCustomAttribute<JSScopeAttribute>();
        if (scope == null) throw new ArgumentException($"Type {type.Name} does not have [JSScope] attribute");
        var target = ResolveScope(realm, scope.Scope);
        InstallType(target, type, instance: null);
    }

    /// <summary>
    /// Install a [JSScope]-attributed instance. Instance methods are bound to this object.
    /// Use this for stateful bindings that need constructor-injected dependencies.
    ///
    /// Example:
    ///   var console = new ConsoleBindings(Console.Out, Console.Error);
    ///   JSBindingRegistry.Install(realm, console);
    /// </summary>
    public static void Install(Realm realm, object instance)
    {
        var type = instance.GetType();
        var scope = type.GetCustomAttribute<JSScopeAttribute>();
        if (scope == null) throw new ArgumentException($"Type {type.Name} does not have [JSScope] attribute");
        var target = ResolveScope(realm, scope.Scope);
        InstallType(target, type, instance);
    }

    /// <summary>
    /// Install all [JSScope] types from the runtime assembly itself.
    /// Called during Realm initialization.
    /// </summary>
    public static void InstallBuiltins(Realm realm)
    {
        Install(realm, typeof(JSBindingRegistry).Assembly);
    }

    private static JSObject ResolveScope(Realm realm, string scope)
    {
        if (scope == "global") return realm.GlobalObject;

        var current = realm.GlobalObject;
        foreach (var part in scope.Split('.'))
        {
            var next = current.Get(part);
            if (next.Type == JSType.Object)
            {
                current = next.AsObject();
            }
            else
            {
                var obj = realm.CreateObject();
                current.Set(part, JSValue.FromObject(obj));
                current = obj;
            }
        }
        return current;
    }

    private static void InstallType(JSObject target, Type type, object? instance)
    {
        var bindingFlags = BindingFlags.Public | (instance != null ? BindingFlags.Instance : BindingFlags.Static);

        foreach (var method in type.GetMethods(bindingFlags))
        {
            var export = method.GetCustomAttribute<JSExportAttribute>();
            if (export == null) continue;

            var jsName = export.Name ?? ToCamelCase(method.Name);
            var trampoline = BuildTrampoline(method, instance);
            target.DefineMethod(jsName, trampoline, method.GetParameters().Length);
        }

        foreach (var prop in type.GetProperties(bindingFlags))
        {
            var attr = prop.GetCustomAttribute<JSPropertyAttribute>();
            if (attr == null) continue;
            var jsName = attr.Name ?? ToCamelCase(prop.Name);
            target.Set(jsName, ConvertToJSValue(prop.GetValue(instance)));
        }

        foreach (var field in type.GetFields(bindingFlags))
        {
            var attr = field.GetCustomAttribute<JSPropertyAttribute>();
            if (attr == null) continue;
            var jsName = attr.Name ?? ToCamelCase(field.Name);
            target.Set(jsName, ConvertToJSValue(field.GetValue(instance)));
        }
    }

    /// <summary>
    /// Build an optimized trampoline for a method.
    /// Uses fast paths for common single/double-param signatures to avoid reflection.
    /// </summary>
    private static Func<JSValue, JSValue[], JSValue> BuildTrampoline(MethodInfo method, object? instance)
    {
        var parameters = method.GetParameters();
        var returnType = method.ReturnType;

        // For static methods, use compiled delegate fast paths
        if (method.IsStatic) return BuildStaticTrampoline(method, parameters, returnType);

        // For instance methods, capture the instance and use reflection
        return (thisArg, args) =>
        {
            var nativeArgs = new object?[parameters.Length];
            for (int i = 0; i < parameters.Length; i++)
            {
                var paramType = parameters[i].ParameterType;
                var jsArg = i < args.Length ? args[i] : JSValue.Undefined;
                nativeArgs[i] = ConvertFromJSValue(jsArg, paramType, args, i);
            }
            var result = method.Invoke(instance, nativeArgs);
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
                return (_, __) => { fn(); return JSValue.Undefined; };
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
                return (_, args) => { fn(args.Length > 0 ? args[0].ToNumber() : 0); return JSValue.Undefined; };
            }
        }

        // Fast path: two double params
        if (parameters.Length == 2
            && parameters[0].ParameterType == typeof(double)
            && parameters[1].ParameterType == typeof(double))
        {
            if (returnType == typeof(double))
            {
                var fn = (Func<double, double, double>)Delegate.CreateDelegate(typeof(Func<double, double, double>), method);
                return (_, args) => JSValue.FromDouble(fn(
                    args.Length > 0 ? args[0].ToNumber() : double.NaN,
                    args.Length > 1 ? args[1].ToNumber() : double.NaN));
            }
        }

        // Fast path: single string param
        if (parameters.Length == 1 && parameters[0].ParameterType == typeof(string))
        {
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

        // Fast path: single JSValue[] param (rest/variadic)
        if (parameters.Length == 1 && parameters[0].ParameterType == typeof(JSValue[]))
        {
            if (returnType == typeof(double))
            {
                var fn = (Func<JSValue[], double>)Delegate.CreateDelegate(typeof(Func<JSValue[], double>), method);
                return (_, args) => JSValue.FromDouble(fn(args));
            }
            if (returnType == typeof(void))
            {
                var fn = (Action<JSValue[]>)Delegate.CreateDelegate(typeof(Action<JSValue[]>), method);
                return (_, args) => { fn(args); return JSValue.Undefined; };
            }
        }

        // General fallback: reflection-based trampoline
        return (thisArg, args) =>
        {
            var nativeArgs = new object?[parameters.Length];
            for (int i = 0; i < parameters.Length; i++)
            {
                var paramType = parameters[i].ParameterType;
                var jsArg = i < args.Length ? args[i] : JSValue.Undefined;
                nativeArgs[i] = ConvertFromJSValue(jsArg, paramType, args, i);
            }
            var result = method.Invoke(null, nativeArgs);
            return ConvertToJSValue(result);
        };
    }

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
    private static JSValue ConvertToJSValue(object? value)
    {
        if (value == null) return JSValue.Undefined;
        if (value is JSValue jsv) return jsv;
        if (value is double d) return JSValue.FromDouble(d);
        if (value is int i) return JSValue.FromDouble(i);
        if (value is string s) return JSValue.FromString(s);
        if (value is bool b) return JSValue.FromBool(b);
        if (value is JSObject obj) return JSValue.FromObject(obj);
        return JSValue.Undefined;
    }

    private static string ToCamelCase(string name)
    {
        if (string.IsNullOrEmpty(name)) return name;
        return char.ToLowerInvariant(name[0]) + name[1..];
    }
}
