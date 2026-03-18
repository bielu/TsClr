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

        // 2. Create EventLoop, install as current, and register timer globals
        EventLoop = new EventLoop();
        EventLoop.Install(); // Set as current BEFORE module init so microtasks queue properly
        InstallTimerGlobals(Realm, EventLoop);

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

    /// <summary>
    /// Install setTimeout, setInterval, clearTimeout, clearInterval, queueMicrotask
    /// on the global object.
    /// </summary>
    private static void InstallTimerGlobals(Realm realm, EventLoop loop)
    {
        var global = realm.GlobalObject;

        global.DefineMethod("setTimeout", (_, args) =>
        {
            var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
            var delay = args.Length > 1 ? (int)args[1].ToNumber() : 0;
            if (!callback.IsCallable)
                throw new JSTypeError("setTimeout callback is not a function");
            var id = loop.SetTimeout(
                () => callback.Call(JSValue.Undefined, []),
                delay);
            return JSNumber.Create(id);
        }, 2);

        global.DefineMethod("setInterval", (_, args) =>
        {
            var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
            var interval = args.Length > 1 ? (int)args[1].ToNumber() : 0;
            if (!callback.IsCallable)
                throw new JSTypeError("setInterval callback is not a function");
            var id = loop.SetInterval(
                () => callback.Call(JSValue.Undefined, []),
                interval);
            return JSNumber.Create(id);
        }, 2);

        global.DefineMethod("clearTimeout", (_, args) =>
        {
            if (args.Length > 0)
                loop.ClearTimeout((int)args[0].ToNumber());
            return JSValue.Undefined;
        }, 1);

        global.DefineMethod("clearInterval", (_, args) =>
        {
            if (args.Length > 0)
                loop.ClearInterval((int)args[0].ToNumber());
            return JSValue.Undefined;
        }, 1);

        global.DefineMethod("queueMicrotask", (_, args) =>
        {
            var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
            if (!callback.IsCallable)
                throw new JSTypeError("queueMicrotask callback is not a function");
            loop.EnqueueMicrotask(
                () => callback.Call(JSValue.Undefined, []));
            return JSValue.Undefined;
        }, 1);
    }
}
