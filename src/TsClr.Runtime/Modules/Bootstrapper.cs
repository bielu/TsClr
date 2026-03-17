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

        // 6. Initialise all modules in dependency order
        initializeModules();

        // 7. Notify plugins: modules loaded
        foreach (var plugin in Plugins)
            plugin.OnModulesLoaded(Realm, this);

        // 8. Run the event loop until all async work completes
        //    (setTimeout callbacks, pending Promise.then microtasks, etc.)
        EventLoop.RunUntilComplete();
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
            return new JSNumber(id);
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
            return new JSNumber(id);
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
