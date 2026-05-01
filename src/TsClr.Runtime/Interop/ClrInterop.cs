using System.Reflection;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Interop;

/// <summary>
/// Resolves CLR namespaces and types for the clr: import specifier.
///
/// Usage from TypeScript:
///   import { DateTime, Guid } from 'clr:System';
///   import { File, Path } from 'clr:System.IO';
///   import HttpClient from 'clr:System.Net.Http/HttpClient';
/// </summary>
public static class ClrInterop
{
    private static readonly Dictionary<string, JSValue> _cache = new();

    /// <summary>
    /// Resolve a clr: specifier to a JSObject namespace.
    ///
    /// For "System.IO" → returns { File, Directory, Path, ... }
    /// For "System.IO/File" → returns the File type wrapper as default export
    /// </summary>
    public static JSValue ResolveClrSpecifier(string specifier)
    {
        if (_cache.TryGetValue(specifier, out var cached))
            return cached;

        JSValue result;

        // Check for Type import: "Namespace/TypeName"
        var slashIdx = specifier.IndexOf('/');
        if (slashIdx >= 0)
        {
            var ns = specifier[..slashIdx];
            var typeName = specifier[(slashIdx + 1)..];
            var type = ResolveType(ns, typeName);
            if (type != null)
            {
                var wrapper = ClrTypeWrapper.Wrap(type);
                // Return as namespace with "default" export
                var nsObj = new JSObject();
                nsObj.TsClrSet("default", wrapper);
                nsObj.TsClrSet(typeName, wrapper);
                result = JSValue.FromObject(nsObj);
            }
            else
            {
                result = JSValue.Undefined;
            }
        }
        else
        {
            // Namespace import: find all public types in this namespace
            result = ResolveNamespace(specifier);
        }

        _cache[specifier] = result;
        return result;
    }

    /// <summary>
    /// Find all public types in a namespace across all loaded assemblies.
    /// Returns a JSObject where each property is a wrapped CLR type.
    /// </summary>
    private static JSValue ResolveNamespace(string namespaceName)
    {
        var ns = new JSObject();
        var found = false;

        foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies())
        {
            // Skip dynamic assemblies
            if (assembly.IsDynamic) continue;

            try
            {
                foreach (var type in assembly.GetTypes())
                {
                    if (type.Namespace != namespaceName) continue;
                    if (!type.IsPublic) continue;
                    if (type.IsNested) continue;
                    // Skip compiler-generated types
                    if (type.Name.StartsWith('<') || type.Name.Contains("__")) continue;

                    ns.TsClrSet(type.Name, ClrTypeWrapper.Wrap(type));
                    found = true;
                }
            }
            catch (ReflectionTypeLoadException)
            {
                // Some assemblies can't enumerate types — skip them
            }
        }

        return found ? JSValue.FromObject(ns) : JSValue.Undefined;
    }

    /// <summary>
    /// Resolve a single type by namespace and name.
    /// </summary>
    private static Type? ResolveType(string namespaceName, string typeName)
    {
        var fullName = $"{namespaceName}.{typeName}";

        foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies())
        {
            if (assembly.IsDynamic) continue;
            var type = assembly.GetType(fullName);
            if (type != null && type.IsPublic) return type;
        }

        return null;
    }

    /// <summary>
    /// Ensure framework assemblies are loaded so their types can be discovered.
    /// Called during bootstrap before any clr: resolution.
    /// </summary>
    public static void EnsureFrameworkAssembliesLoaded()
    {
        // These are the most commonly needed framework assemblies.
        // Loading them ensures their types are available for clr: imports.
        var frameworkAssemblies = new[]
        {
            "System.Runtime",
            "System.Collections",
            "System.Linq",
            "System.Console",
            "System.IO.FileSystem",
            "System.Text.RegularExpressions",
            "System.ComponentModel",
            "System.Threading",
        };

        foreach (var name in frameworkAssemblies)
        {
            try { Assembly.Load(name); }
            catch { /* Not all may be available */ }
        }
    }
}
