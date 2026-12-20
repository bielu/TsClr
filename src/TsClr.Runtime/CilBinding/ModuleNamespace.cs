namespace TsClr.Runtime.CilBinding;

/// <summary>What `import * as ns` gives: the compiled module makes the object once and adds its exports with this</summary>
public static class ModuleNamespace
{
    /// <summary>Adds an export as a property that reads it, as its value can change. It cannot be assigned to.</summary>
    public static void Add(JSObject module, string name, Func<JSValue> read)
        => module.DefineOwnProperty(name, new PropertyDescriptor
        {
            Getter = new JSNativeFunction((_, _) => read(), name, 0),
            Enumerable = true,
            Configurable = false,
        });
}
