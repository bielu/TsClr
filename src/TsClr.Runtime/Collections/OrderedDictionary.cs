namespace TsClr.Runtime.Collections;

/// <summary>
/// Simple ordered dictionary preserving insertion order (for ES property enumeration).
/// </summary>
public class OrderedDictionary<TKey, TValue> where TKey : notnull
{
    private readonly List<KeyValuePair<TKey, TValue>> _list = new();
    private readonly Dictionary<TKey, int> _index = new();

    public int Count => _list.Count;

    public TValue this[TKey key]
    {
        get => _list[_index[key]].Value;
        set
        {
            if (_index.TryGetValue(key, out var idx))
            {
                _list[idx] = new(key, value);
            }
            else
            {
                _index[key] = _list.Count;
                _list.Add(new(key, value));
            }
        }
    }

    public bool ContainsKey(TKey key) => _index.ContainsKey(key);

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

    public bool Remove(TKey key)
    {
        if (!_index.TryGetValue(key, out var idx)) return false;
        _list.RemoveAt(idx);
        _index.Remove(key);
        // Reindex
        for (int i = idx; i < _list.Count; i++)
            _index[_list[i].Key] = i;
        return true;
    }

    public IEnumerable<TKey> Keys => _list.Select(kv => kv.Key);
    public IEnumerable<TValue> Values => _list.Select(kv => kv.Value);
    public IEnumerable<KeyValuePair<TKey, TValue>> Entries => _list;
}
