namespace TsClr.Runtime;

/// <summary>
/// JavaScript Array object.
/// Backed by a .NET List for dense storage.
/// Spec reference: 08-standard-library.md §3.2
/// </summary>
public class JSArray : JSObject
{
    private readonly List<JSValue> _elements;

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

    public override JSValue Get(JSValue propertyKey)
    {
        var key = propertyKey.ToStringJS();

        if (key == "length")
            return new JSNumber(_elements.Count);

        if (uint.TryParse(key, out var index) && index < (uint)_elements.Count)
            return _elements[(int)index];

        // Check own properties (methods installed by runtime)
        var desc = GetOwnPropertyDescriptor(key);
        if (desc != null) return desc.Value ?? Undefined;

        // Prototype
        if (Prototype != null && !Prototype.IsNullOrUndefined)
            return Prototype.Get(propertyKey);

        return Undefined;
    }

    public override bool Set(JSValue propertyKey, JSValue value)
    {
        var key = propertyKey.ToStringJS();

        if (key == "length")
        {
            var newLen = (int)value.ToNumber();
            while (_elements.Count > newLen) _elements.RemoveAt(_elements.Count - 1);
            while (_elements.Count < newLen) _elements.Add(Undefined);
            return true;
        }

        if (uint.TryParse(key, out var index))
        {
            SetIndex((int)index, value);
            return true;
        }

        return base.Set(propertyKey, value);
    }

    public void SetIndex(int index, JSValue value)
    {
        while (_elements.Count <= index)
            _elements.Add(Undefined);
        _elements[index] = value;
    }

    public JSValue GetIndex(int index)
    {
        if (index >= 0 && index < _elements.Count)
            return _elements[index];
        return Undefined;
    }

    public void Push(JSValue value) => _elements.Add(value);

    public JSValue Pop()
    {
        if (_elements.Count == 0) return Undefined;
        var val = _elements[^1];
        _elements.RemoveAt(_elements.Count - 1);
        return val;
    }

    public override string ToStringJS()
        => string.Join(",", _elements.Select(e => e.ToStringJS()));

    /// <summary>
    /// Get all elements as a span-like enumerable. Used by built-in methods.
    /// </summary>
    public IReadOnlyList<JSValue> Elements => _elements;
}
