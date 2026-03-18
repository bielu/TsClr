using TsClr.Runtime.Environment;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// Implement on classes that need to manually configure prototypes
/// (e.g. primitive wrappers where methods operate on thisArg, not a backing instance).
/// Auto-discovered by JSBindingRegistry during InstallBuiltins.
/// </summary>
public interface ICreatePrototype
{
    static abstract void Register(Realm realm);
}
