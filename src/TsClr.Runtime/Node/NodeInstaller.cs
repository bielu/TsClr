using TsClr.Runtime.Environment;
using TsClr.Runtime.Modules;

namespace TsClr.Runtime.Node;

/// <summary>
/// Installs Node.js built-in modules and globals into the runtime.
/// Called automatically by the Bootstrapper so Node APIs are always available.
/// </summary>
public static class NodeInstaller
{
    public static void Install(Realm realm, ModuleResolver resolver)
    {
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
