using System.Runtime.CompilerServices;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// For one property read in the compiled code, a static int remembers at which place the property was found last. The next object that
/// comes by usually has it at the same place, also when it is another object; <see cref="PropertyMap.GetAt"/> checks the name.
/// </summary>
public static class InlineCache
{
    /// <summary>Reads an own property; false when the object has none of that name</summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static bool TryGet(JSObject obj, string key, ref int slot, out JSValue value)
    {
        var props = obj.PropertiesOrNull;
        var desc = props?.GetAt(slot, key) ?? Find(props, key, ref slot);
        if (desc is null)
        {
            value = JSValue.Undefined;
            return false;
        }
        value = desc.Getter is { } getter ? getter.Call(JSValue.FromObject(obj), []) : desc.ValueOrUndefined;
        return true;
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static PropertyDescriptor? Find(PropertyMap? props, string key, ref int slot)
    {
        if (props?.Get(key, out var found) is not { } desc) return null;
        slot = found;
        return desc;
    }
}
