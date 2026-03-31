using System.Runtime.CompilerServices;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// Polymorphic inline cache for property access.
/// First entry is stored inline (monomorphic fast path — zero indirection).
/// Additional entries stored in lazily-allocated overflow arrays.
/// </summary>
public class InlineCache
{
    // Monomorphic fast path — inline fields
    private OrderedDictionary<string, PropertyDescriptor>? _props0;
    private int _version0;
    private int _slot0;

    // State: 0=empty, 1=mono, 2-4=poly, 5+=mega (stop caching)
    private byte _state;

    // Polymorphic overflow (lazily allocated)
    private long[]? _overflow; // packed: [props-hash, version, slot] × 3

    // Overflow storage (separate to keep _overflow as value-type-only for cache line)
    private OrderedDictionary<string, PropertyDescriptor>?[]? _overflowProps;

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public bool TryGet(JSObject obj, string key, out JSValue value)
    {
        var props = obj.GetProperties();

        // Monomorphic fast path — single check, no branches beyond this
        if (ReferenceEquals(props, _props0) && props.ShapeVersion == _version0)
        {
            var desc = props.GetByIndex(_slot0);
            value = desc is { IsAccessorDescriptor: true, Getter: not null }
                ? desc.Getter.Call(obj, [])
                : desc.Value ?? JSValue.Undefined;
            return true;
        }

        // Slow path for poly/mega/miss
        return TryGetSlow(obj, props, key, out value);
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private bool TryGetSlow(JSObject obj, OrderedDictionary<string, PropertyDescriptor> props, string key, out JSValue value)
    {
        var version = props.ShapeVersion;

        // Check overflow entries
        if (_state > 1 && _overflowProps != null)
        {
            var n = Math.Min(_state - 1, 3);
            for (var i = 0; i < n; i++)
            {
                if (ReferenceEquals(_overflowProps[i], props) && _overflow![i * 2] == version)
                {
                    var slot = (int)_overflow[i * 2 + 1];
                    var desc = props.GetByIndex(slot);
                    value = desc is { IsAccessorDescriptor: true, Getter: not null }
                        ? desc.Getter.Call(obj, [])
                        : desc.Value ?? JSValue.Undefined;
                    return true;
                }
            }
        }

        // Megamorphic — bail
        if (_state > 4)
        {
            value = JSValue.Undefined;
            return false;
        }

        // Full lookup
        if (!props.TryGetIndex(key, out var index))
        {
            value = JSValue.Undefined;
            return false;
        }

        // Record
        if (_state == 0)
        {
            _props0 = props;
            _version0 = version;
            _slot0 = index;
            _state = 1;
        }
        else
        {
            if (_overflowProps == null)
            {
                _overflowProps = new OrderedDictionary<string, PropertyDescriptor>?[3];
                _overflow = new long[6]; // 3 entries × 2 longs (version + slot)
            }
            var n = _state - 1;
            if (n < 3)
            {
                _overflowProps[n] = props;
                _overflow![n * 2] = version;
                _overflow[n * 2 + 1] = index;
            }
            _state++;
        }

        var foundDesc = props.GetByIndex(index);
        
        value = foundDesc is { IsAccessorDescriptor: true, Getter: not null }
            ? foundDesc.Getter.Call(obj, [])
            : foundDesc.Value ?? JSValue.Undefined;
        
        return true;
    }
}
