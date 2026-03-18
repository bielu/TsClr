namespace TsClr.Runtime.Globals;

/// <summary>
///     Marks a type or member for JavaScript exposure.
///     On a class:
///     [JSExport]                        → installs on global
///     [JSExport("MyClass")]             → JS constructor named "MyClass"
///     [JSExport("console", AsScope = true)] → scope object (not constructable)
///     - Public constructor → JS `new` works (unless AsScope = true)
///     - No public constructor → `new` throws TypeError
///     - Instance methods → prototype (or scope methods if AsScope)
///     - Static methods → constructor statics (or scope statics for global)
///     - Public members exposed by default, camelCased
///     On a member:
///     [JSExport("customName")] → override the auto-generated JS name
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method | AttributeTargets.Property | AttributeTargets.Field)]
public class JSExportAttribute : Attribute
{
    public JSExportAttribute(string? name = null)
    {
        Name = name;
    }

    public string? Name { get; }

    /// <summary>
    ///     When true, the class is installed as a plain scope object (not a constructor).
    ///     Use for namespace-like objects that shouldn't be `new`-able: console, performance.
    /// </summary>
    public bool AsScope { get; set; }
}

/// <summary>
///     Exclude a public member from JavaScript exposure.
///     Use when a member must be public for C# but shouldn't appear in JS.
/// </summary>
[AttributeUsage(AttributeTargets.Method | AttributeTargets.Property | AttributeTargets.Field)]
public class JSIgnoreAttribute : Attribute
{
}