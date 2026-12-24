namespace TsClr.Runtime.CilBinding;

/// <summary>
/// The arguments object of a strict function. Most functions that have one only read its length and its elements (an event
/// emitter that passes its arguments on), so it keeps the array, and becomes an object with properties only when something
/// treats it as another object: a write, a key list, a descriptor, a property of another name.
/// </summary>
public sealed class StrictArguments : JSObject
{
    private readonly JSValue[] _args;
    private readonly Environment.Realm _realm;

    public StrictArguments(JSValue[] args, Environment.Realm realm)
    {
        _args = args;
        _realm = realm;
        Prototype = realm.ObjectPrototype;
    }

    protected override PropertyMap CreateProperties()
    {
        var properties = new PropertyMap(_args.Length + 3);
        for (var i = 0; i < _args.Length; i++) properties.Add(i.ToString(System.Globalization.CultureInfo.InvariantCulture), _args[i]);
        properties.Add("length", PropertyDescriptor.Data(JSNumber.Create(_args.Length), writable: true, enumerable: false, configurable: true));
        // callee and caller throw (§10.4.4.6)
        var thrower = _realm.ThrowTypeError;
        properties.Add("callee", new PropertyDescriptor { Getter = thrower, Setter = thrower, Enumerable = false, Configurable = false });
        // Symbol.iterator is that of Array.prototype
        var iterKey = JSSymbol.Iterator.PropertyKey;
        if (_realm.ArrayPrototype.GetOwnPropertyDescriptor(iterKey)?.Value is { } iterate)
            properties.Add(iterKey, PropertyDescriptor.Data(iterate, writable: true, enumerable: false, configurable: true));
        return properties;
    }

    private bool TryElement(int index, out JSValue value)
    {
        if ((uint)index < (uint)_args.Length)
        {
            value = _args[index];
            return true;
        }
        value = default;
        return false;
    }

    public override JSValue TsClrGet(string key)
    {
        if (PropertiesOrNull is null)
        {
            if (key == "length") return JSValue.FromDouble(_args.Length);
            if (key.Length is > 0 and < 10 && char.IsAsciiDigit(key[0]) && (key.Length == 1 || key[0] != '0')
                && int.TryParse(key, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var index)
                && TryElement(index, out var element)) return element;
        }
        return base.TsClrGet(key);
    }

    public override JSValue TsClrGet(JSValue propertyKey)
    {
        if (PropertiesOrNull is null && propertyKey.IsNumber && propertyKey.AsNumber() is var number && (int)number == number
            && TryElement((int)number, out var element)) return element;
        return base.TsClrGet(propertyKey);
    }

    /// <summary>Asked for a descriptor, it is an object with properties from then on</summary>
    public override PropertyDescriptor? GetOwnPropertyDescriptor(string key) => GetProperties().Get(key);
}
