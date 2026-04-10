namespace TsClr.Runtime.CilBinding;

/// <summary>
/// ES §10.4.4 Arguments Exotic Objects (mapped variant).
/// Numeric indices proxy to a shared JSValue[] backing array that is
/// also used by the function's parameter locals, enabling bidirectional
/// parameter↔arguments[i] aliasing.
/// </summary>
public class MappedArgumentsObject : JSObject
{
    private readonly JSValue[] _paramStore;
    private readonly int _mappedCount;

    public MappedArgumentsObject(JSValue[] paramStore, int mappedCount)
    {
        _paramStore = paramStore;
        _mappedCount = mappedCount;
    }

    public override JSValue TsClrGet(string key)
    {
        if (TryMapIndex(key, out int idx))
            return _paramStore[idx];
        return base.TsClrGet(key);
    }

    public override JSValue TsClrGet(JSValue key)
    {
        var sKey = ToPropertyKey(key);
        if (TryMapIndex(sKey, out int idx))
            return _paramStore[idx];
        return base.TsClrGet(key);
    }

    public override bool TsClrSet(string key, JSValue value)
    {
        if (TryMapIndex(key, out int idx))
        {
            _paramStore[idx] = value;
            // Also update own property for Object.getOwnPropertyDescriptor consistency
            var desc = GetOwnPropertyDescriptor(key);
            if (desc != null && desc.IsDataDescriptor) desc.Value = value;
            return true;
        }
        return base.TsClrSet(key, value);
    }

    public override bool TsClrSet(JSValue key, JSValue value)
    {
        var sKey = ToPropertyKey(key);
        if (TryMapIndex(sKey, out int idx))
        {
            _paramStore[idx] = value;
            var desc = GetOwnPropertyDescriptor(sKey);
            if (desc != null && desc.IsDataDescriptor) desc.Value = value;
            return true;
        }
        return base.TsClrSet(key, value);
    }

    private bool TryMapIndex(string key, out int idx)
    {
        idx = -1;
        if (key.Length > 0 && key.Length <= 10 && uint.TryParse(key, out uint ui) && ui < (uint)_mappedCount)
        {
            // Check if the property has been unmapped (converted to accessor or made non-writable)
            var desc = GetOwnPropertyDescriptor(key);
            if (desc != null && desc.IsAccessorDescriptor) return false; // unmapped
            idx = (int)ui;
            return true;
        }
        return false;
    }
}
