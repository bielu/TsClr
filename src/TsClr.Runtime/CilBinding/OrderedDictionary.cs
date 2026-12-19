using System.Runtime.CompilerServices;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// Simple ordered dictionary preserving insertion order (for ES property enumeration).
/// Tracks a shape version for inline caching — incremented on structural changes (add/remove).
/// </summary>
public class OrderedDictionary<TKey, TValue> where TKey : notnull
{
    private readonly List<KeyValuePair<TKey, TValue>> _list;

    /// <summary>Most objects have a few properties: looking through those is as fast as hashing, and a hash table costs more than the object</summary>
    private const int UnindexedCount = 8;
    private Dictionary<TKey, int>? _index;

    public OrderedDictionary() => _list = new();

    public OrderedDictionary(int capacity) => _list = new(capacity);

    private bool Find(TKey key, out int index)
    {
        if (_index != null) return _index.TryGetValue(key, out index);
        var entries = System.Runtime.InteropServices.CollectionsMarshal.AsSpan(_list);
        for (var i = 0; i < entries.Length; i++)
        {
            if (!EqualityComparer<TKey>.Default.Equals(entries[i].Key, key)) continue;
            index = i;
            return true;
        }
        index = -1;
        return false;
    }

    private void Append(TKey key, TValue value)
    {
        _list.Add(new(key, value));
        if (_index != null) _index[key] = _list.Count - 1;
        else if (_list.Count > UnindexedCount)
        {
            _index = new(_list.Count * 2);
            for (var i = 0; i < _list.Count; i++) _index[_list[i].Key] = i;
        }
    }

    /// <summary>
    /// Shape version — incremented when keys are added or removed.
    /// Value updates do NOT change the shape (same key, different value).
    /// Used by inline caches to detect when a cached slot index is stale.
    /// </summary>
    public int ShapeVersion { get; private set; }

    public int Count => _list.Count;

    public TValue this[TKey key]
    {
        get => Find(key, out var at) ? _list[at].Value : throw new KeyNotFoundException();
        set
        {
            if (Find(key, out var idx))
            {
                _list[idx] = new(key, value);
                // No shape change — same key, updated value
            }
            else
            {
                Append(key, value);
                ShapeVersion++; // New key added — shape changed
            }
        }
    }

    public bool ContainsKey(TKey key) => Find(key, out _);

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public bool TryGetValue(TKey key, out TValue value)
    {
        if (Find(key, out var idx))
        {
            value = _list[idx].Value;
            return true;
        }
        value = default!;
        return false;
    }

    /// <summary>
    /// Try to get the slot index for a key. Used by inline caching.
    /// Returns true if the key exists, with the index for direct slot access.
    /// </summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public bool TryGetIndex(TKey key, out int index)
        => Find(key, out index);

    /// <summary>
    /// Direct slot access by index. Used by inline cache hits.
    /// Caller must verify ShapeVersion hasn't changed.
    /// </summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public TValue GetByIndex(int index) => _list[index].Value;

    public TKey GetKeyByIndex(int index) => _list[index].Key;

    /// <summary>
    /// Direct slot update by index. Used by inline cache hits for Set.
    /// </summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public void SetByIndex(int index, TKey key, TValue value)
        => _list[index] = new(key, value);

    public bool Remove(TKey key)
    {
        if (!Find(key, out var idx)) return false;
        _list.RemoveAt(idx);
        if (_index != null)
        {
            _index.Remove(key);
            for (var i = idx; i < _list.Count; i++)
                _index[_list[i].Key] = i;
        }
        ShapeVersion++; // Key removed — shape changed
        return true;
    }

    public IEnumerable<TKey> Keys => _list.Select(kv => kv.Key);
    public IEnumerable<TValue> Values => _list.Select(kv => kv.Value);
    public IEnumerable<KeyValuePair<TKey, TValue>> Entries => _list;
}
