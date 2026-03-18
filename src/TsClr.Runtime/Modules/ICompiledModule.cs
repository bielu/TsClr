using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Modules;

/// <summary>
/// Interface implemented by each compiled TypeScript module.
/// The compiler generates classes that implement this interface.
/// Spec reference: 14-bootstrapper-and-modules.md §2.4
/// </summary>
public interface ICompiledModule
{
    /// <summary>
    /// Unique name/specifier for this module (e.g., "index", "utils").
    /// </summary>
    string Name { get; }

    /// <summary>
    /// Initialise the module — run top-level code. Called exactly once.
    /// </summary>
    void Initialize();

    /// <summary>
    /// Get a named export value.
    /// </summary>
    JSValue GetExport(string name);

    /// <summary>
    /// Get all export names.
    /// </summary>
    string[] GetExportNames();
}
