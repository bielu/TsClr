using TsClr.Runtime;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Extensions.PackageShims;

public class ShimInstaller : IModuleProvider
{
    public static void Install(Realm realm, ModuleResolver resolver)
    {
        // Install all [JSExport] types from this assembly (globals)
        JSBindingRegistry.Install(realm, typeof(ShimInstaller).Assembly);
        // Install module-scoped types
        JSBindingRegistry.InstallModules(realm, resolver, typeof(ShimInstaller).Assembly);
    }
}
