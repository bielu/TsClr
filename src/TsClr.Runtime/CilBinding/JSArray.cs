namespace TsClr.Runtime.CilBinding;

/// <summary>
/// JavaScript Array object.
/// Backed by a .NET List for dense storage.
/// Spec reference: 08-standard-library.md §3.2
/// </summary>
public class JSArray : JSObject
{
    private readonly List<JSValue> _elements;

    /// <summary>Set by Object.freeze: the elements and length can no longer be written or deleted.</summary>
    public bool ElementsFrozen { get; set; }

    public JSArray() : this(0) { }

    public JSArray(int capacity)
    {
        _elements = new List<JSValue>(capacity);
    }

    public JSArray(IEnumerable<JSValue> elements)
    {
        _elements = new List<JSValue>(elements);
    }

    public int ArrayLength => _elements.Count;

    public override JSValue TsClrGet(JSValue propertyKey)
    {
        // Fast path: numeric index avoids string conversion round-trip
        if (propertyKey.Type == JSType.Number)
        {
            var d = propertyKey.AsNumber();
            var i = (int)d;
            if (i == d && i >= 0 && i < _elements.Count)
                return _elements[i];
        }
        var key = ToPropertyKey(propertyKey);
        return GetByKey(key);
    }

    public override JSValue TsClrGet(string key) => GetByKey(key);

    private JSValue GetByKey(string key)
    {
        if (key == "length")
        {
            return JSNumber.Create(_elements.Count);
        }

        if (uint.TryParse(key, out var index) && index < (uint)_elements.Count)
        {
            return _elements[(int)index];
        }

        // Check own properties (methods installed by runtime)
        var desc = GetOwnPropertyDescriptor(key);
        if (desc != null)
        {
            return desc.Value ?? JSValue.Undefined;
        }

        // Prototype
        return Prototype?.TsClrGet(key) ?? JSValue.Undefined;
    }

    public override bool TsClrSet(JSValue propertyKey, JSValue value)
    {
        // Fast path: numeric index avoids string conversion round-trip
        if (propertyKey.Type == JSType.Number)
        {
            var d = propertyKey.AsNumber();
            var i = (int)d;
            if (i == d && i >= 0)
            {
                if (ElementsFrozen) return false;
                SetIndex(i, value);
                return true;
            }
        }
        var key = ToPropertyKey(propertyKey);
        return SetByKey(key, value);
    }

    public override bool TsClrSet(string key, JSValue value) => SetByKey(key, value);

    private bool SetByKey(string key, JSValue value)
    {
        if (ElementsFrozen && (key == "length" || uint.TryParse(key, out _))) return false;

        if (key == "length")
        {
            var newLen = (int)value.ToNumber();
            while (_elements.Count > newLen) _elements.RemoveAt(_elements.Count - 1);
            while (_elements.Count < newLen) _elements.Add(JSValue.Undefined);
            return true;
        }

        if (uint.TryParse(key, out var index))
        {
            SetIndex((int)index, value);
            return true;
        }

        return base.TsClrSet(JSValue.FromString(key), value);
    }

    /// <summary>The indices of the elements, then length, then the other properties (§10.4.2: indices first, ascending)</summary>
    public override string[] OwnPropertyKeys()
    {
        var others = base.OwnPropertyKeys();
        var keys = new string[_elements.Count + 1 + others.Length];
        for (var i = 0; i < _elements.Count; i++) keys[i] = i.ToString(System.Globalization.CultureInfo.InvariantCulture);
        keys[_elements.Count] = "length";
        others.CopyTo(keys, _elements.Count + 1);
        return keys;
    }

    /// <summary>The same, with the descriptors; Object.values, Object.entries and spread read these</summary>
    public override IEnumerable<KeyValuePair<string, PropertyDescriptor>> OwnPropertyEntries()
    {
        for (var i = 0; i < _elements.Count; i++)
            yield return new KeyValuePair<string, PropertyDescriptor>(
                i.ToString(System.Globalization.CultureInfo.InvariantCulture),
                PropertyDescriptor.Data(_elements[i], writable: !ElementsFrozen, enumerable: true, configurable: !ElementsFrozen));
        yield return new KeyValuePair<string, PropertyDescriptor>(
            "length", PropertyDescriptor.Data(JSNumber.Create(_elements.Count), writable: !ElementsFrozen, enumerable: false, configurable: false));
        foreach (var entry in base.OwnPropertyEntries()) yield return entry;
    }

    /// <summary>Override to include array indices stored in _elements</summary>
    public override PropertyDescriptor? GetOwnPropertyDescriptor(string key)
    {
        if (uint.TryParse(key, out var index) && index < (uint)_elements.Count)
        {
            return PropertyDescriptor.Data(_elements[(int)index], writable: !ElementsFrozen, enumerable: true, configurable: !ElementsFrozen);
        }
        if (key == "length")
        {
            return PropertyDescriptor.Data(JSNumber.Create(_elements.Count), writable: !ElementsFrozen, enumerable: false, configurable: false);
        }
        return base.GetOwnPropertyDescriptor(key);
    }

    public void SetIndex(int index, JSValue value)
    {
        while (_elements.Count <= index)
            _elements.Add(JSValue.Undefined);
        _elements[index] = value;
    }

    public JSValue GetIndex(int index)
    {
        if (index >= 0 && index < _elements.Count)
        {
            return _elements[index];
        }
        
        return JSValue.Undefined;
    }

    public void ClearElements() => _elements.Clear();
    public void Push(JSValue value) => _elements.Add(value);

    public JSValue Pop()
    {
        if (_elements.Count == 0)
        {
            return JSValue.Undefined;
        }
        
        var val = _elements[^1];
        _elements.RemoveAt(_elements.Count - 1);
        return val;
    }

    public override string ToStringJS() => string.Join(",", _elements.Select(e => e.ToStringJS()));

    public IReadOnlyList<JSValue> Elements => _elements;
}
