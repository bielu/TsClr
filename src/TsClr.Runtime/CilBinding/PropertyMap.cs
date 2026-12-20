using System.Runtime.CompilerServices;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// The own properties of an object, in insertion order (for ES property enumeration).
/// Most objects have a few properties: looking through those is as fast as hashing, and a hash table costs more than the object.
/// Up to <see cref="SmallIndexCount"/> a table of bytes says where a name is. It is found from the length of the name and a few
/// of its characters, as .NET strings do not keep their hash; names that agree in those are compared. Above that it is a Dictionary.
/// </summary>
public sealed class PropertyMap
{
    private struct Entry
    {
        public string Key;
        public PropertyDescriptor Value;
    }

    private const int UnindexedCount = 8;
    private const int SmallIndexCount = 100;

    private Entry[] _entries;
    private int _count;
    private byte[]? _smallIndex; // open addressing; the place of the property plus one, 0 is free
    private Dictionary<string, int>? _index;

    public PropertyMap() => _entries = [];

    public PropertyMap(int capacity) => _entries = capacity == 0 ? [] : new Entry[capacity];

    public int Count => _count;

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    private static bool Same(string candidate, string key)
        // Nearly always the same string object: names in compiled code are literals
        => ReferenceEquals(candidate, key) || (candidate.Length == key.Length && string.Equals(candidate, key));

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    private static int Hash(string key)
    {
        var length = key.Length;
        if (length == 0) return 0;
        var hash = (uint)(length + key[0] * 31 + key[length >> 1] * 961 + key[length - 1] * 29791) * 0x9E3779B1;
        return (int)(hash >> 16);
    }

    private int FindIndexed(string key)
    {
        if (_smallIndex is not { } index) return _index!.TryGetValue(key, out var found) ? found : -1;
        var mask = index.Length - 1;
        for (var i = Hash(key) & mask; index[i] != 0; i = (i + 1) & mask)
        {
            var at = index[i] - 1;
            if (Same(_entries[at].Key, key)) return at;
        }
        return -1;
    }

    /// <summary>Makes the index for the properties that are there, or none when they are few</summary>
    private void Reindex()
    {
        _smallIndex = null;
        _index = null;
        if (_count <= UnindexedCount) return;
        if (_count <= SmallIndexCount)
        {
            // At most half full; the entries fill up before the index does
            _smallIndex = new byte[System.Numerics.BitOperations.RoundUpToPowerOf2((uint)Math.Min(_entries.Length, SmallIndexCount) * 2)];
            for (var i = 0; i < _count; i++) AddToSmallIndex(_smallIndex, _entries[i].Key, i);
            return;
        }
        _index = new(_count * 2);
        for (var i = 0; i < _count; i++) _index[_entries[i].Key] = i;
    }

    private static void AddToSmallIndex(byte[] index, string key, int at)
    {
        var mask = index.Length - 1;
        var i = Hash(key) & mask;
        while (index[i] != 0) i = (i + 1) & mask;
        index[i] = (byte)(at + 1);
    }

    private int Find(string key)
    {
        if (_count > UnindexedCount) return FindIndexed(key);
        var entries = _entries;
        for (var i = 0; i < entries.Length; i++)
        {
            var candidate = entries[i].Key;
            if (candidate is null) break;
            if (Same(candidate, key)) return i;
        }
        return -1;
    }

    /// <summary>Adds a property that is known to be absent</summary>
    internal void Add(string key, PropertyDescriptor value)
    {
        var grown = _count == _entries.Length;
        if (grown) Array.Resize(ref _entries, _count == 0 ? 4 : _count * 2);
        _entries[_count] = new Entry { Key = key, Value = value };
        _count++;
        if (_count <= UnindexedCount) return;
        if (_index != null) _index[key] = _count - 1;
        else if (_smallIndex is { } index && !grown && _count <= SmallIndexCount) AddToSmallIndex(index, key, _count - 1);
        else Reindex();
    }

    /// <summary>Makes room for properties that are about to be added</summary>
    internal void EnsureCapacity(int capacity)
    {
        if (capacity <= _entries.Length) return;
        Array.Resize(ref _entries, capacity);
        if (_smallIndex != null) Reindex();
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

    /// <summary>
    /// Finds a property for a name that is a literal in the compiled code, and keeps that string as the name. The names of the
    /// built-ins are equal strings but other objects, so without this <see cref="GetAt"/> would never find them.
    /// </summary>
    internal PropertyDescriptor? Get(string key, out int index)
    {
        index = Find(key);
        if (index < 0) return null;
        ref var entry = ref _entries[index];
        if (!ReferenceEquals(entry.Key, key)) entry.Key = key;
        return entry.Value;
    }

    public string GetKeyByIndex(int index) => _entries[index].Key;

    internal PropertyDescriptor GetByIndex(int index) => _entries[index].Value;

    public bool Remove(string key)
    {
        var at = Find(key);
        if (at < 0) return false;
        _count--;
        Array.Copy(_entries, at + 1, _entries, at, _count - at);
        _entries[_count] = default;
        if (_index != null && _count > SmallIndexCount)
        {
            _index.Remove(key);
            for (var i = at; i < _count; i++) _index[_entries[i].Key] = i;
        }
        else if (_index != null || _smallIndex != null) Reindex();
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
