using System.Runtime.CompilerServices;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// For one property read in the compiled code, a static int remembers at which place the property was found last. The next object that
/// comes by usually has it at the same place, also when it is another object; <see cref="PropertyMap.GetAt"/> checks the name.
/// </summary>
public static class InlineCache
{
    /// <summary>
    /// Reads a property of the object or of its prototypes. False when there is none of that name, or when one of the objects
    /// on the way is of a kind that answers reads in its own way: the caller then reads it as usual.
    /// </summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static bool TryGet(JSObject obj, string key, ref int slot, out JSValue value)
    {
        var props = obj.PropertiesOrNull;
        var desc = props?.GetAt(slot, key) ?? Find(obj, key, ref slot);
        if (desc is null)
        {
            value = JSValue.Undefined;
            return false;
        }
        value = desc.Getter is { } getter ? getter.Call(JSValue.FromObject(obj), []) : desc.ValueOrUndefined;
        return true;
    }

    /// <summary>The function of a call obj.name(...). That of a string or a number is the one on the prototype; the call passes the string as this.</summary>
    public static JSValue GetMethod(JSValue self, string key, ref int slot)
    {
        JSObject? holder = null;
        if (self.Type == JSType.Object)
        {
            var obj = self.AsObject();
            if (TryGet(obj, key, ref slot, out var own)) return own;
            // An array keeps its elements and length outside its properties, and TryGet has seen that it has no property of this name
            if (obj.GetType() != typeof(JSArray) || IsElementOrLength(key)) return obj.TsClrGet(key);
            holder = obj.Prototype;
        }
        else if (self.Type == JSType.String && !IsElementOrLength(key)) holder = Environment.Realm.Current.StringPrototype;
        else if (self.Type == JSType.Number) holder = Environment.Realm.Current.NumberPrototype;

        if (holder != null && (holder.PropertiesOrNull?.GetAt(slot, key) ?? Find(holder, key, ref slot)) is { IsAccessorDescriptor: false } desc)
            return desc.ValueOrUndefined;
        return JSValue.GetProp(self, key);
    }

    private static bool IsElementOrLength(string key) => key.Length == 0 || char.IsAsciiDigit(key[0]) || key == "length";

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static PropertyDescriptor? Find(JSObject obj, string key, ref int slot)
    {
        for (var holder = obj; holder != null; holder = holder.Prototype)
        {
            var props = holder.PropertiesOrNull;
            var desc = props?.GetAt(slot, key);
            if (desc != null) return desc;
            if (props?.Get(key, out var found) is { } there)
            {
                slot = found;
                return there;
            }
            if (!IsOrdinary(holder, key)) return null;
        }
        return null;
    }

    /// <summary>Whether an object without a property of this name in its map has none at all, so that its prototype is next</summary>
    private static bool IsOrdinary(JSObject obj, string key)
    {
        var type = obj.GetType();
        if (type == typeof(JSObject)) return true;
        // A function makes its own properties when one of them is asked for
        return (type == typeof(JSFunction) || type == typeof(JSNativeFunction))
            && (obj.PropertiesOrNull != null || key is not ("length" or "name" or "prototype"));
    }
}
