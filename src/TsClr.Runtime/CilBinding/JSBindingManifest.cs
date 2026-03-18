using System.Reflection;

namespace TsClr.Runtime.CilBinding;

/// <summary>
///     Generates a manifest of all attribute-driven bindings that the CIL emitter
///     can use to emit direct static calls instead of virtual dispatch.
///     The manifest maps JavaScript names (e.g. "Math.abs") to .NET method signatures
///     (e.g. "TsClr.Runtime.Bindings.MathBindings::Abs(float64)") so the compiler
///     can bypass JSFunction.Call entirely for known builtin calls.
/// </summary>
public static class JSBindingManifest
{
    /// <summary>
    ///     Scan an assembly and return all binding entries.
    ///     The compiler can serialize this to JSON and use it during emission.
    /// </summary>
    public static List<BindingEntry> Scan(Assembly assembly)
    {
        var entries = new List<BindingEntry>();

        foreach (var type in assembly.GetTypes())
        {
            var scope = type.GetCustomAttribute<JSExportAttribute>();
            if (scope == null) continue;

            var prefix = string.IsNullOrEmpty(scope.Name) ? "" : scope.Name + ".";

            foreach (var method in type.GetMethods(BindingFlags.Public | BindingFlags.Static))
            {
                var export = method.GetCustomAttribute<JSExportAttribute>();
                if (export == null) continue;

                var jsName = prefix + (export.Name ?? ToCamelCase(method.Name));
                var paramTypes = method.GetParameters()
                    .Select(p => MapType(p.ParameterType))
                    .ToArray();
                var returnType = MapType(method.ReturnType);

                entries.Add(new BindingEntry(
                    jsName,
                    type.FullName ?? type.Name,
                    method.Name,
                    paramTypes,
                    returnType
                ));
            }
        }

        return entries;
    }

    private static string MapType(Type t)
    {
        if (t == typeof(double)) return "float64";
        if (t == typeof(int)) return "int32";
        if (t == typeof(string)) return "string";
        if (t == typeof(bool)) return "bool";
        if (t == typeof(void)) return "void";
        if (t == typeof(JSValue)) return "JSValue";
        if (t == typeof(JSValue[])) return "JSValue[]";
        if (t == typeof(JSObject)) return "JSObject";
        return "JSValue"; // fallback
    }

    private static string ToCamelCase(string name)
    {
        if (string.IsNullOrEmpty(name)) return name;
        return char.ToLowerInvariant(name[0]) + name[1..];
    }

    public record BindingEntry(
        string JSPath, // e.g. "Math.abs" or "setTimeout"
        string DotNetClass, // e.g. "TsClr.Runtime.Bindings.MathBindings"
        string DotNetMethod, // e.g. "Abs"
        string[] ParamTypes, // e.g. ["float64"]
        string ReturnType // e.g. "float64" or "void" or "JSValue"
    );
}