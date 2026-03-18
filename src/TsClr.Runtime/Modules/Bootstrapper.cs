namespace TsClr.Runtime.Modules;

using TsClr.Runtime.Async;
using TsClr.Runtime.Environment;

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

    /// <summary>
    /// Register a plugin. Call before Main().
    /// </summary>
    public void Use(IBootstrapPlugin plugin) => Plugins.Add(plugin);

    /// <summary>
    /// Main execution entry point.
    /// </summary>
    public void Main(string[] args, Action initializeModules, TsClrConfig? config = null)
    {
        // 1. Create Realm
        Realm = Realm.CreateDefault();

        // 2. Create EventLoop, install as current
        EventLoop = new EventLoop();
        EventLoop.Install();

        // 3. Install instance-based bindings (dependencies injected via constructor)
        Globals.JSBindingRegistry.Install(Realm, new Globals.TimerBindings(EventLoop));
        Globals.JSBindingRegistry.Install(Realm, new Globals.ConsoleBindings());

        // 4. Install attribute-driven bindings from plugins
        foreach (var plugin in Plugins)
        {
            var assembly = plugin.GetType().Assembly;
            Globals.JSBindingRegistry.Install(Realm, assembly);
        }

        // 3. Create ModuleResolver
        ModuleResolver = new ModuleResolver();

        // 4. Load import map
        config ??= TsClrConfig.Load();
        ModuleResolver.LoadImportMap(config);

        // 5. Install Node.js built-in modules and globals
        Node.NodeInstaller.Install(Realm, ModuleResolver);

        // 6. Notify plugins: Realm created
        foreach (var plugin in Plugins)
            plugin.OnRealmCreated(Realm, this);

        // 7. Initialise all modules in dependency order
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

        // 8. Notify plugins: modules loaded
        foreach (var plugin in Plugins)
            plugin.OnModulesLoaded(Realm, this);

        // 9. Run the event loop until all async work completes
        //    (setTimeout callbacks, pending Promise.then microtasks, etc.)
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
    /// </summary>
    private static void FormatAndPrintError(Exception ex)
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
                errorName = errObj.Get("name").ToStringJS();
                errorMessage = errObj.Get("message").ToStringJS();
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
            // Only include compiled TypeScript module frames
            if (!trimmed.Contains("TsClr.Modules.")) continue;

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
        stderr.WriteLine();
    }

    // Timer globals are now installed via TimerBindings (instance-based binding)
    // Console globals are now installed via ConsoleBindings (instance-based binding)
}
