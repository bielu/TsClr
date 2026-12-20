using System.Runtime.CompilerServices;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// Remembers, for one property read in the compiled code, at which place the property was found last. The next object that
/// comes by usually has it at the same place, also when it is another object; <see cref="PropertyMap.GetAt"/> checks the name.
/// </summary>
public sealed class InlineCache
{
    private int _slot;

    /// <summary>Reads an own property; false when the object has none of that name</summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public bool TryGet(JSObject obj, string key, out JSValue value)
    {
        var props = obj.PropertiesOrNull;
        var desc = props?.GetAt(_slot, key) ?? Find(props, key);
        if (desc is null)
        {
            value = JSValue.Undefined;
            return false;
        }
        value = desc.Getter is { } getter ? getter.Call(JSValue.FromObject(obj), []) : desc.ValueOrUndefined;
        return true;
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private PropertyDescriptor? Find(PropertyMap? props, string key)
    {
        if (props?.Get(key, out var slot) is not { } desc) return null;
        _slot = slot;
        return desc;
    }
}
