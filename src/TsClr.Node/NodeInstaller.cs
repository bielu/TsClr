using TsClr.Runtime;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
/// Installs Node.js built-in modules and globals into the runtime.
/// Auto-discovered by the Bootstrapper via IModuleProvider.
/// </summary>
public class NodeInstaller : IModuleProvider
{
    public static void Install(Realm realm, ModuleResolver resolver)
    {
        // Install globals (process, Buffer, etc.) — types with [JSExport] but no Module
        JSBindingRegistry.Install(realm, typeof(NodeInstaller).Assembly);
        // Install non-static global classes
        JSBindingRegistry.Install(realm, typeof(NodeBuffer));
        JSBindingRegistry.Install(realm, typeof(IncomingMessage));
        JSBindingRegistry.Install(realm, typeof(ServerResponse));
        // Auto-discover [JSExport(Module = "...")] classes and register as modules
        JSBindingRegistry.InstallModules(realm, resolver, typeof(NodeInstaller).Assembly);
    }
}
