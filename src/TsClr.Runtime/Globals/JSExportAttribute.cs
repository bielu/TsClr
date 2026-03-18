namespace TsClr.Runtime.Globals;

/// <summary>
/// Marks a class as providing JavaScript bindings installed on a scope object.
/// All public methods become JS-callable, all public properties become JS properties.
/// </summary>
[AttributeUsage(AttributeTargets.Class)]
public class JSScopeAttribute : Attribute
{
    public string Scope { get; }
    public JSScopeAttribute(string scope) => Scope = scope;
}

/// <summary>
/// Maps a C# class to a JavaScript constructor + prototype.
///
/// All public instance members are automatically exposed:
///   - Public methods → prototype methods (or constructor statics if static)
///   - Public properties → prototype getters (or constructor properties if static)
///   - Public constructor → JS `new` constructor
///
/// Use [JSAlias] to override the JS name of any member.
/// Use internal/private to hide members from JS.
/// </summary>
[AttributeUsage(AttributeTargets.Class)]
public class JSObjectAttribute : Attribute
{
    public string? Name { get; }
    public string Scope { get; }

    public JSObjectAttribute(string? name = null, string scope = "global")
    {
        Name = name;
        Scope = scope;
    }
}

/// <summary>
/// Override the JavaScript name of a member. Only needed when the JS name
/// should differ from the C# name (after camelCase conversion).
///
/// Without [JSAlias]: public method `DoSomething()` → JS `doSomething()`
/// With [JSAlias("customName")]: → JS `customName()`
/// </summary>
[AttributeUsage(AttributeTargets.Method | AttributeTargets.Property | AttributeTargets.Field)]
public class JSAliasAttribute : Attribute
{
    public string Name { get; }
    public JSAliasAttribute(string name) => Name = name;
}

/// <summary>
/// Exclude a public member from JavaScript exposure.
/// Use when a member must be public for C# but shouldn't appear in JS.
/// </summary>
[AttributeUsage(AttributeTargets.Method | AttributeTargets.Property | AttributeTargets.Field)]
public class JSIgnoreAttribute : Attribute { }

// === Backward compatibility aliases ===
// These still work but [JSAlias] is preferred for name overrides.
// Public members without any attribute are exposed by default.

/// <summary>Alias for [JSAlias]. Kept for backward compatibility.</summary>
[AttributeUsage(AttributeTargets.Method)]
public class JSExportAttribute : JSAliasAttribute
{
    public JSExportAttribute(string? name = null) : base(name ?? "") { }
}

/// <summary>Alias for [JSAlias]. Kept for backward compatibility.</summary>
[AttributeUsage(AttributeTargets.Property | AttributeTargets.Field)]
public class JSPropertyAttribute : JSAliasAttribute
{
    public JSPropertyAttribute(string? name = null) : base(name ?? "") { }
}
