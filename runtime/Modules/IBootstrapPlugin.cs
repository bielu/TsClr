namespace TsClr.Runtime.Modules;

using TsClr.Runtime.Environment;

/// <summary>
/// Plugin interface for extending the TsClr bootstrapper.
/// Plugins can modify the Realm, register globals, intercept module resolution, etc.
/// Spec reference: 14-bootstrapper-and-modules.md §1.3
/// </summary>
public interface IBootstrapPlugin
{
    /// <summary>
    /// Called after the Realm is created but before any modules are loaded.
    /// </summary>
    void OnRealmCreated(Realm realm, Bootstrapper bootstrapper);

    /// <summary>
    /// Called after all modules have been initialised.
    /// Default implementation does nothing.
    /// </summary>
    void OnModulesLoaded(Realm realm, Bootstrapper bootstrapper) { }
}
