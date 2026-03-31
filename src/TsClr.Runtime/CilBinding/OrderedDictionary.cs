using System.Runtime.CompilerServices;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// Simple ordered dictionary preserving insertion order (for ES property enumeration).
/// Tracks a shape version for inline caching — incremented on structural changes (add/remove).
/// </summary>
public class OrderedDictionary<TKey, TValue> where TKey : notnull
{
    private readonly List<KeyValuePair<TKey, TValue>> _list;
    private readonly Dictionary<TKey, int> _index;

    public OrderedDictionary()
    {
        _list = new();
        _index = new();
    }

    public OrderedDictionary(int capacity)
    {
        _list = new(capacity);
        _index = new(capacity);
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
        get => _list[_index[key]].Value;
        set
        {
            if (_index.TryGetValue(key, out var idx))
            {
                _list[idx] = new(key, value);
                // No shape change — same key, updated value
            }
            else
            {
                _index[key] = _list.Count;
                _list.Add(new(key, value));
                ShapeVersion++; // New key added — shape changed
            }
        }
    }

    public bool ContainsKey(TKey key) => _index.ContainsKey(key);

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public bool TryGetValue(TKey key, out TValue value)
    {
        if (_index.TryGetValue(key, out var idx))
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
        => _index.TryGetValue(key, out index);

    /// <summary>
    /// Direct slot access by index. Used by inline cache hits.
    /// Caller must verify ShapeVersion hasn't changed.
    /// </summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public TValue GetByIndex(int index) => _list[index].Value;

    /// <summary>
    /// Direct slot update by index. Used by inline cache hits for Set.
    /// </summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public void SetByIndex(int index, TKey key, TValue value)
        => _list[index] = new(key, value);

    public bool Remove(TKey key)
    {
        if (!_index.TryGetValue(key, out var idx)) return false;
        _list.RemoveAt(idx);
        _index.Remove(key);
        // Reindex
        for (var i = idx; i < _list.Count; i++)
            _index[_list[i].Key] = i;
        ShapeVersion++; // Key removed — shape changed
        return true;
    }

    public IEnumerable<TKey> Keys => _list.Select(kv => kv.Key);
    public IEnumerable<TValue> Values => _list.Select(kv => kv.Value);
    public IEnumerable<KeyValuePair<TKey, TValue>> Entries => _list;
}
