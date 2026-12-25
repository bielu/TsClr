namespace TsClr.Runtime.CilBinding;

/// <summary>The elements of an array: what a List does, kept in the array itself instead of in an object of its own</summary>
internal struct ElementList
{
    private JSValue[] _items;
    private int _count;

    public ElementList(int capacity) => _items = capacity == 0 ? [] : new JSValue[capacity];

    /// <summary>Keeps this array, which nobody else may write to afterwards</summary>
    public ElementList(JSValue[] own)
    {
        _items = own;
        _count = own.Length;
    }

    public readonly int Count => _count;

    public readonly Span<JSValue> Span => new(_items, 0, _count);

    public readonly ArraySegment<JSValue> Segment => new(_items, 0, _count);

    /// <summary>The element at an index that is known to be there: only the end of the storage is checked</summary>
    public readonly JSValue this[int index]
    {
        get => _items[index];
        set => _items[index] = value;
    }

    public void Add(JSValue value)
    {
        if (_count == _items.Length) Grow();
        _items[_count++] = value;
    }

    private void Grow() => Array.Resize(ref _items, Math.Max(4, (int)Math.Min(2L * _items.Length, Array.MaxLength)));

    public void RemoveAt(int index)
    {
        _count--;
        if (index < _count) Array.Copy(_items, index + 1, _items, index, _count - index);
        _items[_count] = default;
    }

    public void Clear()
    {
        Array.Clear(_items, 0, _count);
        _count = 0;
    }
}
