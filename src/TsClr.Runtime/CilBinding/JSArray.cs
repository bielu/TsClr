namespace TsClr.Runtime.CilBinding;

/// <summary>
/// JavaScript Array object.
/// Its elements are dense, in an array of .NET.
/// Spec reference: 08-standard-library.md §3.2
/// </summary>
public class JSArray : JSObject
{
    private ElementList _elements; // not readonly: that would work on a copy

    // Indices with no element (after delete, or past the end when a longer index is written): they read as undefined,
    // but are not own properties, so they are not listed by Object.keys or for-in, and `in` is false
    private HashSet<int>? _holes;

    /// <summary>Whether a key is an array index as it is written: "1", not "01" or "+1". Most keys are names, which end at the first character</summary>
    private static bool IsIndex(string key, out uint index)
    {
        index = 0;
        return key.Length > 0 && char.IsAsciiDigit(key[0]) && (key[0] != '0' || key.Length == 1)
            && uint.TryParse(key, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out index);
    }

    private bool IsHole(int index) => _holes != null && _holes.Contains(index);

    /// <summary>Set by Object.freeze: the elements and length can no longer be written or deleted.</summary>
    public bool ElementsFrozen { get; set; }

    public JSArray() : this(0) { }

    public JSArray(int capacity)
    {
        _elements = new ElementList(capacity);
    }

    public JSArray(IEnumerable<JSValue> elements)
    {
        _elements = new ElementList(elements.ToArray());
    }

    private JSArray(JSValue[] own) => _elements = new ElementList(own);

    /// <summary>An array that keeps these elements without a copy: they are made for it, and nobody writes to them afterwards</summary>
    internal static JSArray Owning(JSValue[] elements, JSObject prototype) => new(elements) { Prototype = prototype };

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

        if (IsIndex(key, out var index) && index < (uint)_elements.Count)
        {
            return _elements[(int)index];
        }

        // Its other properties, and those of its prototypes: a getter gets the array as this
        return GetWithReceiver(key, JSValue.FromObject(this));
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
        if (ElementsFrozen && (key == "length" || IsIndex(key, out _))) return false;

        if (key == "length")
        {
            var newLen = (int)value.ToNumber();
            while (_elements.Count > newLen) { _elements.RemoveAt(_elements.Count - 1); _holes?.Remove(_elements.Count); }
            while (_elements.Count < newLen) { (_holes ??= new()).Add(_elements.Count); _elements.Add(JSValue.Undefined); }
            return true;
        }

        if (IsIndex(key, out var index))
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
        var keys = new List<string>(_elements.Count + 1 + others.Length);
        for (var i = 0; i < _elements.Count; i++)
            if (!IsHole(i)) keys.Add(i.ToString(System.Globalization.CultureInfo.InvariantCulture));
        keys.Add("length");
        keys.AddRange(others);
        return keys.ToArray();
    }

    /// <summary>The same, with the descriptors; Object.values, Object.entries and spread read these</summary>
    public override IEnumerable<KeyValuePair<string, PropertyDescriptor>> OwnPropertyEntries()
    {
        for (var i = 0; i < _elements.Count; i++)
        {
            if (IsHole(i)) continue;
            yield return new KeyValuePair<string, PropertyDescriptor>(
                i.ToString(System.Globalization.CultureInfo.InvariantCulture),
                PropertyDescriptor.Data(_elements[i], writable: !ElementsFrozen, enumerable: true, configurable: !ElementsFrozen));
        }
        yield return new KeyValuePair<string, PropertyDescriptor>(
            "length", PropertyDescriptor.Data(JSNumber.Create(_elements.Count), writable: !ElementsFrozen, enumerable: false, configurable: false));
        foreach (var entry in base.OwnPropertyEntries()) yield return entry;
    }

    /// <summary>Override to include array indices stored in _elements</summary>
    public override PropertyDescriptor? GetOwnPropertyDescriptor(string key)
    {
        if (IsIndex(key, out var index) && index < (uint)_elements.Count)
        {
            if (IsHole((int)index)) return null;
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
        while (_elements.Count < index) { (_holes ??= new()).Add(_elements.Count); _elements.Add(JSValue.Undefined); }
        if (_elements.Count == index) _elements.Add(value);
        else { _elements[index] = value; _holes?.Remove(index); }
    }

    /// <summary>The element at an index that the array has</summary>
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.AggressiveInlining)]
    internal bool TryGetElement(double key, out JSValue element)
    {
        var index = (int)key;
        var elements = _elements.Span;
        if (index == key && (uint)index < (uint)elements.Length)
        {
            element = elements[index];
            return true;
        }
        element = default;
        return false;
    }

    public JSValue GetIndex(int index)
    {
        if (index >= 0 && index < _elements.Count)
        {
            return _elements[index];
        }
        
        return JSValue.Undefined;
    }

    public void ClearElements() { _elements.Clear(); _holes = null; }
    public void Push(JSValue value) => _elements.Add(value);

    /// <summary>Removes the first element; false, with nothing done, when there are indices without one, which would move too</summary>
    internal bool TryRemoveFirst()
    {
        if (_holes is { Count: > 0 }) return false;
        _elements.RemoveAt(0);
        return true;
    }

    public JSValue Pop()
    {
        if (_elements.Count == 0)
        {
            return JSValue.Undefined;
        }
        
        var val = _elements[_elements.Count - 1];
        _elements.RemoveAt(_elements.Count - 1);
        _holes?.Remove(_elements.Count);
        return val;
    }

    /// <summary>False for an index that has no element: forEach, map and the others skip these</summary>
    public bool HasElement(int index) => index >= 0 && index < _elements.Count && !IsHole(index);

    /// <summary>Adds an index with no element (what map gives for one in its source)</summary>
    public void PushHole()
    {
        (_holes ??= new()).Add(_elements.Count);
        _elements.Add(JSValue.Undefined);
    }

    public override bool TsClrDelete(JSValue propertyKey)
    {
        var key = ToPropertyKey(propertyKey);
        if (IsIndex(key, out var index) && index < (uint)_elements.Count)
        {
            if (ElementsFrozen) return false;
            _elements[(int)index] = JSValue.Undefined;
            (_holes ??= new()).Add((int)index);
            return true;
        }
        return base.TsClrDelete(propertyKey);
    }

    public override bool TsClrHas(JSValue propertyKey) => TsClrHas(ToPropertyKey(propertyKey));

    public override bool TsClrHas(string key)
    {
        if (IsIndex(key, out var index)) return index < (uint)_elements.Count ? !IsHole((int)index) : base.TsClrHas(key);
        return key == "length" || base.TsClrHas(key);
    }

    public override string ToStringJS() => Join(",");

    [ThreadStatic] private static HashSet<JSArray>? _joining;

    /// <summary>The elements as text: null and undefined are empty, and so is an array that is being joined already (it contains itself)</summary>
    public string Join(string separator)
    {
        _joining ??= new HashSet<JSArray>(ReferenceEqualityComparer.Instance);
        if (!_joining.Add(this)) return "";
        try { return string.Join(separator, _elements.Span.ToArray().Select(e => e.IsNullOrUndefined ? "" : e.ToStringJS())); }
        finally { _joining.Remove(this); }
    }

    public IReadOnlyList<JSValue> Elements => _elements.Segment;
}
