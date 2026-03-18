using TsClr.Runtime;

namespace TsClr.Runtime.Environment;

/// <summary>
/// Interface for assemblies that provide JS modules.
/// Implementations are auto-discovered by the Bootstrapper.
/// </summary>
public interface IModuleProvider
{
    static abstract void Install(Realm realm, ModuleResolver resolver);
}
