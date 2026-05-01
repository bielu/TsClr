using System.Reflection;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Interop;

namespace TsClr.Runtime;

/// <summary>
/// Resolves import specifiers to module namespace objects at runtime.
/// All compiled import statements route through this class.
/// Spec reference: 14-bootstrapper-and-modules.md §2
/// </summary>
public class ModuleResolver
{
    private readonly Dictionary<string, ICompiledModule> _compiledModules = new();
    private readonly Dictionary<string, JSValue> _nativeModules = new();
    private readonly Dictionary<string, JSValue> _moduleCache = new();
    private readonly Dictionary<string, string> _importMap = new();

    private static ModuleResolver? _current;
    public static ModuleResolver Current => _current ?? throw new InvalidOperationException("No ModuleResolver initialized");

    public ModuleResolver(TsClrConfig config)
    {
        _current = this;
        foreach (var (specifier, target) in config.Imports)
        {
            _importMap[specifier] = target;
        }
    }

    /// <summary>
    /// Register a compiled module class.
    /// </summary>
    public void RegisterCompiledModule(string specifier, ICompiledModule module)
    {
        _compiledModules[specifier] = module;
    }

    /// <summary>
    /// Register a native (C#-implemented) module.
    /// The moduleNamespace is a JSObject with the module's exports.
    /// </summary>
    public void RegisterNativeModule(string specifier, JSValue moduleNamespace)
    {
        _nativeModules[specifier] = moduleNamespace;
        // Also register without node: prefix
        if (specifier.StartsWith("node:"))
            _nativeModules[specifier[5..]] = moduleNamespace;
    }

    /// <summary>
    /// Resolve an import specifier to a module namespace object.
    /// Called by compiled import statements at runtime.
    /// </summary>
    public JSValue Resolve(string specifier, string fromModule = "")
    {
        // Check cache first
        var cacheKey = $"{fromModule}::{specifier}";
        if (_moduleCache.TryGetValue(cacheKey, out var cached))
            return cached;

        // Apply import map
        var resolved = ApplyImportMap(specifier);

        JSValue result;

        if (resolved.StartsWith("native:"))
        {
            // Native C# module
            var nativeKey = resolved[7..];
            result = _nativeModules.GetValueOrDefault(nativeKey, JSValue.Undefined);
        }
        else if (resolved.StartsWith("internal:"))
        {
            // Internal compiled module
            var moduleName = resolved[9..];
            result = ResolveCompiledModule(moduleName);
        }
        else if (resolved.StartsWith("clr:"))
        {
            var clrRef = resolved[4..];

            // If it looks like a .dll reference, load the external assembly
            if (clrRef.EndsWith(".dll") || clrRef.StartsWith("npmref-"))
            {
                result = ResolveExternalAssembly(clrRef);
            }
            else
            {
                // CLR namespace/type import: resolve .NET types via reflection
                result = ClrInterop.ResolveClrSpecifier(clrRef);

                // Fallback to external assembly if namespace resolution found nothing
                if (result.IsNullOrUndefined)
                    result = ResolveExternalAssembly(clrRef);
            }
        }
        else
        {
            // Try as native module, then compiled module
            if (_nativeModules.TryGetValue(specifier, out var native))
            {
                result = native;
            }
            else
            {
                // Try stripping ./ prefix and resolving as internal
                var cleanSpec = specifier.TrimStart('.', '/').Replace(".ts", "").Replace(".js", "");
                result = ResolveCompiledModule(cleanSpec);
            }
        }

        _moduleCache[cacheKey] = result;
        return result;
    }

    /// <summary>
    /// Get a specific export from a module.
    /// Called by compiled code for: import { foo } from "./bar"
    /// </summary>
    public JSValue ResolveExport(string specifier, string exportName, string fromModule = "")
    {
        var moduleNs = Resolve(specifier, fromModule);
        if (moduleNs.Type == JSType.Object && moduleNs.AsObject() is JSObject obj)
            return obj.TsClrGet(new JSString(exportName));
        return JSValue.Undefined;
    }

    private string ApplyImportMap(string specifier)
    {
        // Exact match
        if (_importMap.TryGetValue(specifier, out var mapped))
            return mapped;

        // Try without ./ prefix
        var clean = specifier.TrimStart('.', '/');
        if (_importMap.TryGetValue(clean, out mapped))
            return mapped;

        return specifier;
    }

    private JSValue ResolveCompiledModule(string moduleName)
    {
        // Try exact name
        if (_compiledModules.TryGetValue(moduleName, out var mod))
        {
            mod.Initialize();
            return CreateModuleNamespace(mod);
        }

        // Try with various name normalizations (including legacy TsClr.Modules. prefix)
        var normalizedNames = new[]
        {
            moduleName,
            moduleName.Replace("TsClr.Modules.", ""),
            moduleName.Replace(".", "_"),
            "TsClr.Modules." + moduleName,
        };

        foreach (var name in normalizedNames)
        {
            if (_compiledModules.TryGetValue(name, out mod))
            {
                mod.Initialize();
                return CreateModuleNamespace(mod);
            }
        }

        return JSValue.Undefined;
    }

    private JSValue CreateModuleNamespace(ICompiledModule module)
    {
        var ns = new JSObject();
        foreach (var name in module.GetExportNames())
        {
            var exportValue = module.GetExport(name);
            ns.TsClrSet(new JSString(name), exportValue);
        }
        return ns;
    }

    /// <summary>
    /// Try to resolve a require() specifier as a compiled npm package.
    /// Searches for DLLs named npmref-{specifier}-*.dll in the app directory.
    /// </summary>
    public JSValue ResolveNpmPackage(string specifier)
    {
        var baseDir = AppDomain.CurrentDomain.BaseDirectory;
        var sanitized = specifier.Replace("/", "_").Replace("@", "").Replace("\\", "_");

        // Search for npmref-{name}-{version}.dll
        try
        {
            var candidates = Directory.GetFiles(baseDir, $"npmref-{sanitized}-*.dll");
            if (candidates.Length > 0)
            {
                var result = ResolveExternalAssembly(Path.GetFileName(candidates[0]));
                if (!result.IsNullOrUndefined)
                {
                    // Cache it as a native module for future lookups
                    _nativeModules[specifier] = result;
                    return result;
                }
            }
        }
        catch { }

        return JSValue.Undefined;
    }

    private JSValue ResolveExternalAssembly(string assemblyRef)
    {
        // Load a compiled npm module DLL and resolve its exports
        try
        {
            // assemblyRef is like "npmref-express-5.2.1.dll"
            var dllName = assemblyRef.EndsWith(".dll") ? assemblyRef : assemblyRef + ".dll";

            // Search in the same directory as the entry assembly
            var searchDirs = new[]
            {
                AppDomain.CurrentDomain.BaseDirectory,
                Path.GetDirectoryName(Assembly.GetEntryAssembly()?.Location) ?? "",
                System.Environment.CurrentDirectory,
            };

            Assembly? assembly = null;
            foreach (var dir in searchDirs)
            {
                var dllPath = Path.Combine(dir, dllName);
                if (File.Exists(dllPath))
                {
                    assembly = Assembly.LoadFrom(dllPath);
                    break;
                }
            }

            if (assembly == null) return JSValue.Undefined;

            // Initialize all modules in the correct dependency order
            // by calling $InitializeAll on the entry point class
            var entryType = assembly.GetType("TsClr.EntryPoint");
            if (entryType != null)
            {
                var initAllMethod = entryType.GetMethod("$InitializeAll",
                    BindingFlags.NonPublic | BindingFlags.Static);
                try { initAllMethod?.Invoke(null, null); }
                catch (Exception ex)
                {
                    var innerMsg = ex.InnerException?.Message ?? ex.Message;
                    var innerType = ex.InnerException?.GetType().Name ?? ex.GetType().Name;
                    Console.Error.WriteLine($"[tsclr] Warning: Module init error in {assemblyRef}: [{innerType}] {innerMsg}");
                }
            }

            // Collect exports from all module classes
            var ns = new JSObject();
            foreach (var type in assembly.GetTypes())
            {
                var isModule = type.GetCustomAttribute<CompiledModuleAttribute>() != null
                    || (type.FullName?.StartsWith("TsClr.Modules.") ?? false);
                if (!isModule) continue;

                // Get all $GetExport$ methods
                foreach (var method in type.GetMethods(BindingFlags.Public | BindingFlags.Static))
                {
                    if (!method.Name.StartsWith("$GetExport$")) continue;
                    var exportName = method.Name["$GetExport$".Length..];
                    var value = (JSValue)method.Invoke(null, null)!;
                    ns.TsClrSet(exportName, value);
                }

                // Also check for __bundleExport field (bundled npm modules without CJS)
                var bundleExportField = type.GetField("__bundleExport",
                    BindingFlags.Public | BindingFlags.Static);
                if (bundleExportField != null)
                {
                    var value = (JSValue)bundleExportField.GetValue(null)!;
                    ns.TsClrSet("default", value);
                    // Expose all properties of the bundle export as named exports
                    // (ESM bundled modules store exports like { Foo, Bar } in module.exports)
                    if (value.IsObject && value.AsObject() is JSObject exportObj)
                    {
                        foreach (var key in exportObj.OwnPropertyKeys())
                        {
                            if (key == "default") continue;
                            ns.TsClrSet(key, exportObj.TsClrGet(key));
                        }
                    }
                }
            }

            // If there's a "default" export, cache and return it
            var defaultExport = ns.TsClrGet("default");
            if (!defaultExport.IsNullOrUndefined)
            {
                // For CJS modules, the "default" is module.exports
                return JSValue.FromObject(ns);
            }

            return JSValue.FromObject(ns);
        }
        catch (Exception ex)
        {
            var msg = ex is TargetInvocationException tie ? tie.InnerException?.Message ?? ex.Message : ex.Message;
            Console.Error.WriteLine($"[tsclr] Warning: Failed to load npm module {assemblyRef}: {msg}");
            return JSValue.Undefined;
        }
    }
}
