namespace TsClr.Runtime.Globals;

/// <summary>
/// Marks a class as providing JavaScript bindings.
/// Works with both static classes (pure functions like Math) and
/// instance classes (stateful bindings like console, timers).
///
/// For instance classes: create the instance with dependencies injected
/// via constructor, then register with JSBindingRegistry.Install(realm, instance).
/// </summary>
[AttributeUsage(AttributeTargets.Class)]
public class JSScopeAttribute : Attribute
{
    /// <summary>
    /// Where to install: "global" for global object, or a dotted path like "console" or "Math".
    /// </summary>
    public string Scope { get; }

    public JSScopeAttribute(string scope) => Scope = scope;
}

/// <summary>
/// Marks a method as a JavaScript-callable function.
/// Works on both static and instance methods.
///
/// Supported parameter types:
///   - JSValue (raw, no conversion)
///   - double / int (auto-converted via ToNumber)
///   - string (auto-converted via ToStringJS)
///   - bool (auto-converted via ToBoolean)
///   - JSValue[] (rest params — receives remaining args)
///
/// Supported return types:
///   - JSValue (raw), double, string, bool, void
/// </summary>
[AttributeUsage(AttributeTargets.Method)]
public class JSExportAttribute : Attribute
{
    public string? Name { get; }
    public JSExportAttribute(string? name = null) => Name = name;
}

/// <summary>
/// Marks a property or field as a JavaScript property.
/// Works on both static and instance members.
/// </summary>
[AttributeUsage(AttributeTargets.Property | AttributeTargets.Field)]
public class JSPropertyAttribute : Attribute
{
    public string? Name { get; }
    public JSPropertyAttribute(string? name = null) => Name = name;
}
