namespace TsClr.Runtime.Modules;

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

    public ModuleResolver()
    {
        _current = this;
    }

    /// <summary>
    /// Load import map from a TsClrConfig.
    /// </summary>
    public void LoadImportMap(TsClrConfig config)
    {
        foreach (var (specifier, target) in config.Imports)
            _importMap[specifier] = target;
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
            // External compiled assembly — load and resolve
            var assemblyRef = resolved[4..];
            result = ResolveExternalAssembly(assemblyRef);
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
            return obj.Get(new JSString(exportName));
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

        // Try with various name normalizations
        var normalizedNames = new[]
        {
            moduleName,
            moduleName.Replace("TsClr.Modules.", ""),
            moduleName.Replace(".", "_"),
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
            ns.Set(new JSString(name), exportValue);
        }
        return ns;
    }

    private JSValue ResolveExternalAssembly(string assemblyRef)
    {
        // TODO: Load external .NET assembly and resolve its entry module
        // For now, return undefined — external assemblies need compilation first
        return JSValue.Undefined;
    }
}
