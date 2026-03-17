using TsClr.Runtime;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Modules;
using TsClr.Node.Modules;
using TsClr.Node.Globals;

namespace TsClr.Node;

/// <summary>
/// Node.js compatibility binding provider.
/// Registers all Node.js built-in modules and globals.
///
/// Usage:
///   bootstrapper.Use(new NodeBindingProvider());
///
/// Or in tsclr.config.json:
///   { "bindingProviders": ["TsClr.Node"] }
/// </summary>
public class NodeBindingProvider : IBootstrapPlugin
{
    public void OnRealmCreated(Realm realm, Bootstrapper bootstrapper)
    {
        var resolver = bootstrapper.ModuleResolver!;

        // Register Node.js built-in modules
        resolver.RegisterNativeModule("fs", FsModule.Create(realm));
        resolver.RegisterNativeModule("node:fs", FsModule.Create(realm));
        resolver.RegisterNativeModule("fs/promises", FsPromisesModule.Create(realm));
        resolver.RegisterNativeModule("node:fs/promises", FsPromisesModule.Create(realm));

        resolver.RegisterNativeModule("path", PathModule.Create());
        resolver.RegisterNativeModule("node:path", PathModule.Create());

        resolver.RegisterNativeModule("os", OsModule.Create());
        resolver.RegisterNativeModule("node:os", OsModule.Create());

        resolver.RegisterNativeModule("url", UrlModule.Create());
        resolver.RegisterNativeModule("node:url", UrlModule.Create());

        resolver.RegisterNativeModule("events", EventsModule.Create(realm));
        resolver.RegisterNativeModule("node:events", EventsModule.Create(realm));

        resolver.RegisterNativeModule("util", UtilModule.Create());
        resolver.RegisterNativeModule("node:util", UtilModule.Create());

        resolver.RegisterNativeModule("crypto", CryptoModule.Create());
        resolver.RegisterNativeModule("node:crypto", CryptoModule.Create());

        // Register Node.js globals
        ProcessGlobal.Install(realm);
        BufferGlobal.Install(realm);
    }
}
