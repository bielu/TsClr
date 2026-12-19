using System.Globalization;
using TsClr.Runtime.Builtins;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// A typed array (ES §10.4.5): its elements are read from and written to the buffer. An index outside it has no
/// property, and writing one does nothing.
/// </summary>
internal sealed class TypedArrayObject(TypedArrayConstructor.TypedArrayData data) : JSObject(6)
{
    public JSValue GetIndex(int index) =>
        (uint)index < (uint)data.Length ? TypedArrayConstructor.GetValue(data, index) : JSValue.Undefined;

    public void SetIndex(int index, JSValue value)
    {
        if ((uint)index < (uint)data.Length) TypedArrayConstructor.SetValue(data, index, value);
        else _ = Operations.JSRuntime.ToNumeric(value);
    }

    /// <summary>Whether the key is a number (ES §7.1.21): a fraction or a negative one is an index too, just never a valid one</summary>
    private static bool IsIndex(string key, out int index)
    {
        index = -1;
        if (key.Length == 0 || (!char.IsAsciiDigit(key[0]) && key[0] != '-')) return false;
        if (key == "-0") return true;
        if (!double.TryParse(key, NumberStyles.Float, CultureInfo.InvariantCulture, out var number)
            || JSNumber.Create(number).ToStringJS() != key) return false;
        if (number >= 0 && number < int.MaxValue && Math.Floor(number) == number) index = (int)number;
        return true;
    }

    private static bool IsIndex(JSValue key, out int index)
    {
        index = -1;
        if (key.Type == JSType.Number)
        {
            var number = key.ToNumber();
            if (number >= 0 && number < int.MaxValue && Math.Floor(number) == number) index = (int)number;
            return true;
        }
        return key.Type != JSType.Symbol && IsIndex(ToPropertyKey(key), out index);
    }

    public override JSValue TsClrGet(JSValue propertyKey) => IsIndex(propertyKey, out var i) ? GetIndex(i) : base.TsClrGet(propertyKey);

    public override JSValue TsClrGet(string key) => IsIndex(key, out var i) ? GetIndex(i) : base.TsClrGet(key);

    public override bool TsClrSet(JSValue propertyKey, JSValue value)
    {
        if (!IsIndex(propertyKey, out var i)) return base.TsClrSet(propertyKey, value);
        SetIndex(i, value);
        return true;
    }

    public override bool TsClrSet(string key, JSValue value)
    {
        if (!IsIndex(key, out var i)) return base.TsClrSet(key, value);
        SetIndex(i, value);
        return true;
    }

    public override bool TsClrHas(JSValue propertyKey) =>
        IsIndex(propertyKey, out var i) ? (uint)i < (uint)data.Length : base.TsClrHas(propertyKey);

    public override bool TsClrHas(string key) => IsIndex(key, out var i) ? (uint)i < (uint)data.Length : base.TsClrHas(key);

    public override bool TsClrDelete(JSValue propertyKey) =>
        IsIndex(propertyKey, out var i) ? (uint)i >= (uint)data.Length : base.TsClrDelete(propertyKey);

    public override PropertyDescriptor? GetOwnPropertyDescriptor(string key)
    {
        if (!IsIndex(key, out var i)) return base.GetOwnPropertyDescriptor(key);
        return (uint)i < (uint)data.Length ? PropertyDescriptor.Data(GetIndex(i)) : null;
    }

    public override bool DefineOwnProperty(string key, PropertyDescriptor desc)
    {
        if (!IsIndex(key, out var i)) return base.DefineOwnProperty(key, desc);
        if ((uint)i >= (uint)data.Length || desc.IsAccessorDescriptor) return false;
        if (desc.Value is { } value) SetIndex(i, value);
        return true;
    }

    public override string[] OwnPropertyKeys()
    {
        var others = base.OwnPropertyKeys();
        var keys = new string[data.Length + others.Length];
        for (var i = 0; i < data.Length; i++) keys[i] = i.ToString(CultureInfo.InvariantCulture);
        others.CopyTo(keys, data.Length);
        return keys;
    }

    public override IEnumerable<KeyValuePair<string, PropertyDescriptor>> OwnPropertyEntries()
    {
        for (var i = 0; i < data.Length; i++)
            yield return new(i.ToString(CultureInfo.InvariantCulture), PropertyDescriptor.Data(GetIndex(i)));
        foreach (var entry in base.OwnPropertyEntries()) yield return entry;
    }
}
