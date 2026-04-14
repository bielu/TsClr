namespace TsClr.Runtime.CilBinding;

/// <summary>
/// ES §10.4.4 Arguments Exotic Object with mapped parameter bindings.
/// Numeric indices that correspond to formal parameters are aliased through
/// a shared paramStore array, so writes to arguments[i] are visible as
/// parameter reads and vice versa.
/// </summary>
public class MappedArgumentsObject : JSObject
{
    private readonly JSValue[] _paramStore;
    private readonly int _mappedCount;
    /// <summary>Which indices are still mapped (unmapped by accessor defineProperty)</summary>
    private readonly bool[] _isMapped;

    public MappedArgumentsObject(JSValue[] paramStore, int mappedCount)
    {
        _paramStore = paramStore;
        _mappedCount = mappedCount;
        _isMapped = new bool[mappedCount];
        for (var i = 0; i < mappedCount; i++)
            _isMapped[i] = true;
    }

    /// <summary>Override GetOwnPropertyDescriptor to reflect current paramStore value for mapped indices</summary>
    public override PropertyDescriptor? GetOwnPropertyDescriptor(string key)
    {
        var desc = base.GetOwnPropertyDescriptor(key);
        if (desc != null && IsMappedIndex(key, out var idx) && !desc.IsAccessorDescriptor)
        {
            desc.Value = _paramStore[idx];
        }
        return desc;
    }

    private bool IsMappedIndex(string key, out int idx)
    {
        idx = -1;
        if (key.Length == 0 || key[0] < '0' || key[0] > '9') return false;
        if (!int.TryParse(key, out idx)) return false;
        return idx >= 0 && idx < _mappedCount && _isMapped[idx];
    }

    public override JSValue TsClrGet(string key)
    {
        if (IsMappedIndex(key, out var idx))
            return _paramStore[idx];
        return base.TsClrGet(key);
    }

    public override JSValue TsClrGet(JSValue propertyKey)
    {
        var key = ToPropertyKey(propertyKey);
        if (IsMappedIndex(key, out var idx))
            return _paramStore[idx];
        return base.TsClrGet(propertyKey);
    }

    public override bool TsClrSet(string key, JSValue value)
    {
        if (IsMappedIndex(key, out var idx))
        {
            _paramStore[idx] = value;
            // Also update the underlying property descriptor so Object.getOwnPropertyDescriptor sees the new value
            var desc = GetOwnPropertyDescriptor(key);
            if (desc != null && !desc.IsAccessorDescriptor)
                desc.Value = value;
            return true;
        }
        return base.TsClrSet(key, value);
    }

    public override bool TsClrSet(JSValue propertyKey, JSValue value)
    {
        var key = ToPropertyKey(propertyKey);
        if (IsMappedIndex(key, out var idx))
        {
            _paramStore[idx] = value;
            var desc = GetOwnPropertyDescriptor(key);
            if (desc != null && !desc.IsAccessorDescriptor)
                desc.Value = value;
            return true;
        }
        return base.TsClrSet(propertyKey, value);
    }

    /// <summary>
    /// ES §10.4.4.2 [[DefineOwnProperty]]:
    /// - If accessor descriptor → unmap the index
    /// - If data descriptor with value → update paramStore via mapping
    /// - If writable:false → unmap after updating value
    /// </summary>
    public override bool DefineOwnProperty(string key, PropertyDescriptor desc)
    {
        if (IsMappedIndex(key, out var idx))
        {
            // ES §10.4.4.2 step 5: get the current descriptor
            var existing = GetOwnPropertyDescriptor(key);

            if (desc.IsAccessorDescriptor)
            {
                // Step 8a: accessor descriptor → unmap
                _isMapped[idx] = false;
                // Let ordinary DefineOwnProperty handle it
                return base.DefineOwnProperty(key, desc);
            }

            // Data descriptor on a mapped index
            if (desc.Value.HasValue)
            {
                // Update the paramStore (this is the mapping)
                _paramStore[idx] = desc.Value.Value;
            }

            // Let ordinary DefineOwnProperty update the property
            var result = base.DefineOwnProperty(key, desc);

            // Step 8c: if writable is explicitly set to false, unmap
            if (desc.HasWritable && !desc.Writable)
                _isMapped[idx] = false;

            return result;
        }

        return base.DefineOwnProperty(key, desc);
    }
}
