using System.Runtime.CompilerServices;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// Monomorphic inline cache for property access.
/// Caches the last {object shape version, slot index} pair for a property name.
/// When the same property is accessed on an object with the same shape,
/// the cached slot index is used directly — skipping the dictionary lookup.
///
/// This is the runtime component of V8's "hidden class" optimization.
/// The compiler emits InlineCache instances as static fields, one per property access site.
/// </summary>
public class InlineCache
{
    // Cached state — volatile for thread safety (JS is single-threaded but .NET JIT may reorder)
    private int _cachedShapeVersion = -1;
    private int _cachedSlotIndex = -1;
    private Collections.OrderedDictionary<string, PropertyDescriptor>? _cachedProperties;

    /// <summary>
    /// Try to get a property value using the inline cache.
    /// Returns true if cache hit, false if miss (caller must fall back to full lookup).
    /// </summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public bool TryGet(JSObject obj, string key, out JSValue value)
    {
        var props = obj.GetProperties();
        if (ReferenceEquals(props, _cachedProperties) && props.ShapeVersion == _cachedShapeVersion)
        {
            var desc = props.GetByIndex(_cachedSlotIndex);
            if (desc.IsAccessorDescriptor && desc.Getter != null)
            {
                value = desc.Getter.Call(obj, []);
                return true;
            }
            value = desc.Value ?? JSValue.Undefined;
            return true;
        }

        // Cache miss — do full lookup and update cache
        if (props.TryGetIndex(key, out var index))
        {
            _cachedProperties = props;
            _cachedShapeVersion = props.ShapeVersion;
            _cachedSlotIndex = index;

            var desc = props.GetByIndex(index);
            if (desc.IsAccessorDescriptor && desc.Getter != null)
            {
                value = desc.Getter.Call(obj, []);
                return true;
            }
            value = desc.Value ?? JSValue.Undefined;
            return true;
        }

        value = JSValue.Undefined;
        return false; // Property not found on this object — caller walks prototype chain
    }
}
