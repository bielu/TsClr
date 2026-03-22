namespace TsClr.Runtime.CilBinding;

/// <summary>
///     Marks a type or member for JavaScript exposure.
///     On a class:
///     [JSExport]                             → installs on global
///     [JSExport("MyClass")]                  → JS constructor named "MyClass"
///     [JSExport("console", AsScope = true)]  → scope object (not constructable)
///     [JSExport("EventEmitter", Module = "events")]  → require("events").EventEmitter
///     On a member:
///     [JSExport("customName")]               → override the auto-generated JS name
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method | AttributeTargets.Property | AttributeTargets.Field, Inherited = false)]
public class JSExportAttribute : Attribute
{
    public JSExportAttribute(string? name = null) => Name = name;

    public string? Name { get; }

    /// <summary>
    /// When true, the class is installed as a plain scope object (not a constructor).
    /// </summary>
    public bool AsScope { get; set; }

    /// <summary>
    /// Register this class as part of an importable module.
    /// When set, the class is available via import/require instead of as a global.
    /// Both bare specifier and "node:" prefix are registered automatically.
    ///
    ///   [JSExport("EventEmitter", Module = "events")]
    ///   // → require("events").EventEmitter
    ///   // → require("node:events").EventEmitter
    ///
    ///   [JSExport(Module = "crypto")]
    ///   // → require("crypto").randomUUID()
    ///   // → require("node:crypto").randomUUID()
    /// </summary>
    public string? Module { get; set; }

    /// <summary>
    /// Override Function.length (expected argument count) for prototype methods.
    /// Defaults to -1 (auto-detect: 0 for prototype methods, parameter count for trampolines).
    /// </summary>
    public int ExpectedArgsLength { get; set; } = -1;
}

/// <summary>
/// Exclude a public member from JavaScript exposure.
/// </summary>
[AttributeUsage(AttributeTargets.Method | AttributeTargets.Property | AttributeTargets.Field)]
public class JSIgnoreAttribute : Attribute { }
