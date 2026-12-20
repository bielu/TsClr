using System.Runtime.CompilerServices;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// The own properties of an object, in insertion order (for ES property enumeration).
/// Most objects have a few properties: looking through those is as fast as hashing, and a hash table costs more than the object.
/// </summary>
public sealed class PropertyMap
{
    private struct Entry
    {
        public string Key;
        public PropertyDescriptor Value;
    }

    private const int UnindexedCount = 8;

    private Entry[] _entries;
    private int _count;
    private Dictionary<string, int>? _index;

    public PropertyMap() => _entries = [];

    public PropertyMap(int capacity) => _entries = capacity == 0 ? [] : new Entry[capacity];

    public int Count => _count;

    private int Find(string key)
    {
        if (_index != null) return _index.TryGetValue(key, out var at) ? at : -1;
        var entries = _entries;
        for (var i = 0; i < entries.Length; i++)
        {
            var candidate = entries[i].Key;
            if (candidate is null) break;
            // Nearly always the same string object: names in compiled code are literals
            if (ReferenceEquals(candidate, key) || (candidate.Length == key.Length && string.Equals(candidate, key))) return i;
        }
        return -1;
    }

    /// <summary>Adds a property that is known to be absent</summary>
    internal void Add(string key, PropertyDescriptor value)
    {
        if (_count == _entries.Length) Array.Resize(ref _entries, _count == 0 ? 4 : _count * 2);
        _entries[_count] = new Entry { Key = key, Value = value };
        if (_index != null) _index[key] = _count;
        _count++;
        if (_index == null && _count > UnindexedCount)
        {
            _index = new(_count * 2);
            for (var i = 0; i < _count; i++) _index[_entries[i].Key] = i;
        }
    }

    public PropertyDescriptor this[string key]
    {
        set
        {
            var at = Find(key);
            if (at >= 0) _entries[at].Value = value;
            else Add(key, value);
        }
    }

    public bool ContainsKey(string key) => Find(key) >= 0;

    public PropertyDescriptor? Get(string key)
    {
        var at = Find(key);
        return at >= 0 ? _entries[at].Value : null;
    }

    public bool TryGetValue(string key, out PropertyDescriptor value)
    {
        var at = Find(key);
        value = at >= 0 ? _entries[at].Value : null!;
        return at >= 0;
    }

    /// <summary>
    /// The property at a place where it was found before, perhaps in another object: objects made by the same code have
    /// their properties in the same order. The name is compared, so a wrong guess gives null and not another property.
    /// </summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    internal PropertyDescriptor? GetAt(int index, string key)
    {
        var entries = _entries;
        return (uint)index < (uint)entries.Length && ReferenceEquals(entries[index].Key, key) ? entries[index].Value : null;
    }

    internal PropertyDescriptor? Get(string key, out int index)
    {
        index = Find(key);
        return index >= 0 ? _entries[index].Value : null;
    }

    public string GetKeyByIndex(int index) => _entries[index].Key;

    public bool Remove(string key)
    {
        var at = Find(key);
        if (at < 0) return false;
        _count--;
        Array.Copy(_entries, at + 1, _entries, at, _count - at);
        _entries[_count] = default;
        if (_index != null)
        {
            _index.Remove(key);
            for (var i = at; i < _count; i++) _index[_entries[i].Key] = i;
        }
        return true;
    }

    /// <summary>A property that is added while this runs is listed too; one that is removed is not</summary>
    public IEnumerable<KeyValuePair<string, PropertyDescriptor>> Entries
    {
        get
        {
            for (var i = 0; i < _count; i++) yield return new(_entries[i].Key, _entries[i].Value);
        }
    }
}
