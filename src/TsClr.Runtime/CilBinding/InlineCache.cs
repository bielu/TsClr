using System.Runtime.CompilerServices;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// For one property read in the compiled code, a static int remembers at which place the property was found last. The next object that
/// comes by usually has it at the same place, also when it is another object; <see cref="PropertyMap.TryGetAt"/> checks the name.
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
        if (obj.PropertiesOrNull is { } props && props.TryGetAt(slot, key, out value) && !value.IsDescriptor) return true;
        return TryGetOther(obj, key, ref slot, out value);
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static bool TryGetOther(JSObject obj, string key, ref int slot, out JSValue value)
    {
        if (!Find(obj, key, ref slot, out value))
        {
            value = JSValue.Undefined;
            return false;
        }
        if (value.IsDescriptor) value = value.AsDescriptor().Read(JSValue.FromObject(obj));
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

        if (holder != null && Find(holder, key, ref slot, out var stored))
        {
            if (!stored.IsDescriptor) return stored;
            if (!stored.AsDescriptor().IsAccessorDescriptor) return stored.AsDescriptor().ValueOrUndefined;
        }
        return JSValue.GetProp(self, key);
    }

    private static bool IsElementOrLength(string key) => key.Length == 0 || char.IsAsciiDigit(key[0]) || key == "length";

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static bool Find(JSObject obj, string key, ref int slot, out JSValue stored)
    {
        for (var holder = obj; holder != null; holder = holder.Prototype)
        {
            if (holder.PropertiesOrNull is { } props)
            {
                if (props.TryGetAt(slot, key, out stored)) return true;
                // A method is nearly always on a prototype: the object itself is passed over by the bits of the names it has had
                if (props.MayHave(key) && props.TryGet(key, out var found, out stored))
                {
                    slot = found;
                    return true;
                }
            }
            if (!IsOrdinary(holder, key)) break;
        }
        stored = default;
        return false;
    }

    /// <summary>Whether an object without a property of this name in its map has none at all, so that its prototype is next</summary>
    private static bool IsOrdinary(JSObject obj, string key)
    {
        if (obj.GetType() == typeof(JSObject)) return true;
        // A function makes its own properties when one of them is asked for
        return (obj.GetType() == typeof(JSFunction) || obj.GetType() == typeof(JSNativeFunction))
            && (obj.PropertiesOrNull != null || key is not ("length" or "name" or "prototype"));
    }
}
