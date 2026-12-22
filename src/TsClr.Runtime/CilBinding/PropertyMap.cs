using System.Runtime.CompilerServices;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// The own properties of an object, in insertion order (for ES property enumeration).
/// Most objects have a few properties: looking through those is as fast as hashing, and a hash table costs more than the object.
/// A property that is writable, enumerable and configurable, as nearly all are, is only its value here. The descriptor of one is
/// made when something asks for it, and then stays, as whoever asked may change it: ask for the value where that will do.
/// Up to <see cref="SmallIndexCount"/> a table of bytes says where a name is. It is found from the length of the name and a few
/// of its characters, as .NET strings do not keep their hash; names that agree in those are compared. Above that it is a Dictionary.
/// </summary>
public sealed class PropertyMap
{
    private struct Entry
    {
        public string Key;
        public JSValue Value; // or the descriptor, see JSValue.ForDescriptor
    }

    private static PropertyDescriptor DescriptorOf(ref Entry entry)
    {
        if (entry.Value.IsDescriptor) return entry.Value.AsDescriptor();
        var descriptor = PropertyDescriptor.Data(entry.Value);
        entry.Value = JSValue.ForDescriptor(descriptor);
        return descriptor;
    }

    private static JSValue Stored(PropertyDescriptor descriptor)
        => descriptor.IsPlain ? descriptor.ValueOrUndefined : JSValue.ForDescriptor(descriptor);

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
        if ((_names & NameBit(key)) == 0) return -1;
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
        var count = _count;
        if (count > UnindexedCount) return FindIndexed(key);
        var entries = _entries;
        if ((uint)count > (uint)entries.Length) return -1;
        for (var i = 0; i < count; i++)
            if (ReferenceEquals(entries[i].Key, key)) return i;
        // Most names that are asked for and not found this way are not there: every method is looked for in the object first
        return (_names & NameBit(key)) == 0 ? -1 : FindEqual(key);
    }

    /// <summary>The names that were ever added, by one bit each made from the length and the first character</summary>
    private ulong _names;

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    private static ulong NameBit(string key) => 1UL << ((key.Length + (key.Length > 0 ? key[0] * 7 : 0)) & 63);

    /// <summary>False when no property of this name was ever added, so that it is surely not there; true says nothing</summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    internal bool MayHave(string key) => (_names & NameBit(key)) != 0;

    [MethodImpl(MethodImplOptions.NoInlining)]
    private int FindEqual(string key)
    {
        for (var i = 0; i < _count; i++)
            if (Same(_entries[i].Key, key)) return i;
        return -1;
    }

    /// <summary>Adds a property that is known to be absent</summary>
    internal void Add(string key, PropertyDescriptor value) => Add(key, Stored(value));

    /// <summary>Adds a writable, enumerable and configurable property that is known to be absent</summary>
    internal void Add(string key, JSValue value)
    {
        var grown = _count == _entries.Length;
        if (grown) Array.Resize(ref _entries, _count == 0 ? 4 : _count * 2);
        _names |= NameBit(key);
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
            if (at >= 0) _entries[at].Value = Stored(value);
            else Add(key, Stored(value));
        }
    }

    /// <summary>Makes this a writable, enumerable and configurable property, whatever it was</summary>
    internal void Put(string key, JSValue value)
    {
        var at = Find(key);
        if (at >= 0) _entries[at].Value = value;
        else Add(key, value);
    }

    /// <summary>Where the property is, or -1</summary>
    internal int IndexOf(string key) => Find(key);

    /// <summary>The value at a place, or in its stead the descriptor (<see cref="JSValue.IsDescriptor"/>)</summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    internal ref JSValue StoredAt(int index) => ref _entries[index].Value;

    internal bool IsEnumerable(int index) => !_entries[index].Value.IsDescriptor || _entries[index].Value.AsDescriptor().Enumerable;

    public bool ContainsKey(string key) => Find(key) >= 0;

    public PropertyDescriptor? Get(string key)
    {
        var at = Find(key);
        return at >= 0 ? DescriptorOf(ref _entries[at]) : null;
    }

    public bool TryGetValue(string key, out PropertyDescriptor value)
    {
        var at = Find(key);
        value = at >= 0 ? DescriptorOf(ref _entries[at]) : null!;
        return at >= 0;
    }

    /// <summary>
    /// The property at a place where it was found before, perhaps in another object: objects made by the same code have
    /// their properties in the same order. The name is compared, so a wrong guess gives false and not another property. What it
    /// finds may be a descriptor.
    /// </summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    internal bool TryGetAt(int index, string key, out JSValue stored)
    {
        var entries = _entries;
        if ((uint)index < (uint)entries.Length && ReferenceEquals(entries[index].Key, key))
        {
            stored = entries[index].Value;
            return true;
        }
        stored = default;
        return false;
    }

    /// <summary>
    /// Finds a property for a name that is a literal in the compiled code, and keeps that string as the name. The names of the
    /// built-ins are equal strings but other objects, so without this <see cref="TryGetAt"/> would never find them.
    /// </summary>
    internal bool TryGet(string key, out int index, out JSValue stored)
    {
        index = Find(key);
        if (index < 0)
        {
            stored = default;
            return false;
        }
        ref var entry = ref _entries[index];
        if (!ReferenceEquals(entry.Key, key)) entry.Key = key;
        stored = entry.Value;
        return true;
    }

    public string GetKeyByIndex(int index) => _entries[index].Key;

    internal PropertyDescriptor GetByIndex(int index) => DescriptorOf(ref _entries[index]);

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
            for (var i = 0; i < _count; i++) yield return new(_entries[i].Key, GetByIndex(i));
        }
    }
}
