using System.Reflection;
using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime;

/// <summary>
/// Main entry point for all TsClr programs.
/// Every compiled program runs through this class.
/// Spec reference: 14-bootstrapper-and-modules.md §1
/// </summary>
public class Bootstrapper
{
    public Realm? Realm { get; private set; }
    public ModuleResolver? ModuleResolver { get; private set; }
    public EventLoop? EventLoop { get; private set; }
    public List<IBootstrapPlugin> Plugins { get; } = new();

    public void Use(IBootstrapPlugin plugin) => Plugins.Add(plugin);

    public void Main(string[] args, Action initializeModules, TsClrConfig? config = null)
    {
        config ??= TsClrConfig.Load();

        Realm = Realm.CreateDefault();
        EventLoop = new EventLoop().Install();

        JSBindingRegistry.Install(Realm, new Globals.Timer(EventLoop));
        JSBindingRegistry.Install(Realm, new Globals.Console());
        foreach (var plugin in Plugins)
        {
            var assembly = plugin.GetType().Assembly;
            JSBindingRegistry.Install(Realm, assembly);
        }

        ModuleResolver = new ModuleResolver(config);
        DiscoverModuleProviders(Realm, ModuleResolver);

        // Ensure .NET framework assemblies are loaded for clr: imports
        Interop.ClrInterop.EnsureFrameworkAssembliesLoaded();

        foreach (var plugin in Plugins)
        {
            plugin.OnRealmCreated(Realm, this);
        }

        try
        {
            initializeModules();
        }
        catch (JSException ex)
        {
            FormatAndPrintError(ex);
            System.Environment.Exit(1);
            return;
        }

        foreach (var plugin in Plugins)
        {
            plugin.OnModulesLoaded(Realm, this);
        }

        try
        {
            EventLoop.RunUntilComplete();
        }
        catch (JSException ex)
        {
            FormatAndPrintError(ex);
            System.Environment.Exit(1);
        }
    }

    /// <summary>
    /// Format a JS error with a clean, readable stack trace that maps back to source.
    /// In Debug builds, also prints the full .NET stack trace for diagnostics.
    /// </summary>
    public static void FormatAndPrintError(Exception ex)
    {
        var stderr = Console.Error;

        // Extract the JS error message
        string errorName;
        string errorMessage;
        if (ex is JSException jsEx)
        {
            var val = jsEx.ErrorValue;
            if (val.Type == JSType.Object && val.AsObject() is JSObject errObj)
            {
                errorName = errObj.TsClrGet("name").ToStringJS();
                errorMessage = errObj.TsClrGet("message").ToStringJS();
                if (errorName == "undefined") errorName = "Error";
            }
            else
            {
                errorName = "Error";
                errorMessage = val.ToStringJS();
            }
        }
        else if (ex is JSTypeError typeErr)
        {
            errorName = "TypeError";
            errorMessage = typeErr.Message;
        }
        else
        {
            errorName = ex.GetType().Name;
            errorMessage = ex.Message;
        }

        stderr.WriteLine();
        stderr.WriteLine($"{errorName}: {errorMessage}");

        // Parse the .NET stack trace and map back to TypeScript source
        var trace = ex.StackTrace ?? "";
        var frames = trace.Split('\n', StringSplitOptions.RemoveEmptyEntries);
        foreach (var frame in frames)
        {
            var trimmed = frame.Trim();
            // Only include compiled TypeScript module frames — skip runtime internals
            if (trimmed.Contains("TsClr.Runtime.") || trimmed.Contains("TsClr.EntryPoint")
                || trimmed.Contains("System.") || !trimmed.Contains("$")) continue;

            var methodPart = trimmed;
            var atIdx = methodPart.IndexOf("at ");
            if (atIdx >= 0) methodPart = methodPart[(atIdx + 3)..];
            var parenIdx = methodPart.IndexOf('(');
            if (parenIdx > 0) methodPart = methodPart[..parenIdx];

            // Extract module class and function name
            var parts = methodPart.Split('.');
            var funcName = parts.Length > 0 ? parts[^1] : methodPart;
            var moduleClass = string.Join(".", parts[..^1]); // e.g. TsClr.Modules.example
            var displayName = funcName == "$Initialize" ? "<module>" : funcName;

            // Look up source location from the compiled source map
            var sourceLoc = SourceMapRegistry.Lookup(moduleClass, funcName);
            if (sourceLoc != null)
            {
                stderr.WriteLine($"    at {displayName} ({sourceLoc})");
            }
            else
            {
                var moduleName = parts.Length > 2 ? parts[^2] : "";
                stderr.WriteLine($"    at {displayName} ({moduleName})");
            }
        }

#if DEBUG
        // In Debug mode, print the full .NET stack trace for diagnostics
        stderr.WriteLine();
        stderr.WriteLine("[debug] Full .NET stack trace:");
        stderr.WriteLine(ex.ToString());
#endif
        stderr.WriteLine();
    }

    /// <summary>
    /// Scan all referenced assemblies for IModuleProvider implementations and invoke them.
    /// This auto-discovers TsClr.Node and any other module assemblies.
    /// </summary>
    private static void DiscoverModuleProviders(Realm realm, ModuleResolver resolver)
    {
        // Ensure referenced assemblies are loaded (they may not be loaded yet if nothing has used them)
        foreach (var asmName in Assembly.GetExecutingAssembly().GetReferencedAssemblies())
        {
            try { Assembly.Load(asmName); } catch { }
        }
        // Also load assemblies referenced by the entry point (the compiled program)
        var entry = Assembly.GetEntryAssembly();
        if (entry != null)
        {
            foreach (var asmName in entry.GetReferencedAssemblies())
            {
                try { Assembly.Load(asmName); } catch { }
            }
        }

        var iface = typeof(IModuleProvider);
        foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies())
        {
            try
            {
                foreach (var type in assembly.GetTypes())
                {
                    if (type.IsAbstract || type.IsInterface) continue;
                    if (!iface.IsAssignableFrom(type)) continue;
                    var installMethod = type.GetMethod("Install", BindingFlags.Public | BindingFlags.Static,
                        [typeof(Realm), typeof(ModuleResolver)]);
                    installMethod?.Invoke(null, [realm, resolver]);
                }
            }
            catch (ReflectionTypeLoadException) { }
        }
    }
}
