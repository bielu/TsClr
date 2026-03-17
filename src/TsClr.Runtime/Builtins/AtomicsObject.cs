namespace TsClr.Runtime.Builtins;

/// <summary>
/// Atomics global object — provides atomic operations on SharedArrayBuffer/TypedArray.
/// Uses lock-based approach for MVP correctness.
/// </summary>
public static class AtomicsObject
{
    private static readonly object _lock = new();

    public static void Install(Environment.Realm realm)
    {
        var atomics = new JSObject();
        atomics.Prototype = realm.ObjectPrototype;

        atomics.DefineMethod("add", (_, args) =>
        {
            var (data, index) = GetTypedArrayAndIndex(args);
            lock (_lock)
            {
                var old = TypedArrayConstructor.GetElement(data, index);
                var value = args.Length > 2 ? args[2].ToNumber() : 0;
                TypedArrayConstructor.SetElement(data, index, old + value);
                return new JSNumber(old);
            }
        }, 3);

        atomics.DefineMethod("sub", (_, args) =>
        {
            var (data, index) = GetTypedArrayAndIndex(args);
            lock (_lock)
            {
                var old = TypedArrayConstructor.GetElement(data, index);
                var value = args.Length > 2 ? args[2].ToNumber() : 0;
                TypedArrayConstructor.SetElement(data, index, old - value);
                return new JSNumber(old);
            }
        }, 3);

        atomics.DefineMethod("and", (_, args) =>
        {
            var (data, index) = GetTypedArrayAndIndex(args);
            lock (_lock)
            {
                var old = (int)TypedArrayConstructor.GetElement(data, index);
                var value = args.Length > 2 ? (int)args[2].ToNumber() : 0;
                TypedArrayConstructor.SetElement(data, index, old & value);
                return new JSNumber(old);
            }
        }, 3);

        atomics.DefineMethod("or", (_, args) =>
        {
            var (data, index) = GetTypedArrayAndIndex(args);
            lock (_lock)
            {
                var old = (int)TypedArrayConstructor.GetElement(data, index);
                var value = args.Length > 2 ? (int)args[2].ToNumber() : 0;
                TypedArrayConstructor.SetElement(data, index, old | value);
                return new JSNumber(old);
            }
        }, 3);

        atomics.DefineMethod("xor", (_, args) =>
        {
            var (data, index) = GetTypedArrayAndIndex(args);
            lock (_lock)
            {
                var old = (int)TypedArrayConstructor.GetElement(data, index);
                var value = args.Length > 2 ? (int)args[2].ToNumber() : 0;
                TypedArrayConstructor.SetElement(data, index, old ^ value);
                return new JSNumber(old);
            }
        }, 3);

        atomics.DefineMethod("load", (_, args) =>
        {
            var (data, index) = GetTypedArrayAndIndex(args);
            lock (_lock)
            {
                return new JSNumber(TypedArrayConstructor.GetElement(data, index));
            }
        }, 2);

        atomics.DefineMethod("store", (_, args) =>
        {
            var (data, index) = GetTypedArrayAndIndex(args);
            var value = args.Length > 2 ? args[2].ToNumber() : 0;
            lock (_lock)
            {
                TypedArrayConstructor.SetElement(data, index, value);
                return new JSNumber(value);
            }
        }, 3);

        atomics.DefineMethod("exchange", (_, args) =>
        {
            var (data, index) = GetTypedArrayAndIndex(args);
            var value = args.Length > 2 ? args[2].ToNumber() : 0;
            lock (_lock)
            {
                var old = TypedArrayConstructor.GetElement(data, index);
                TypedArrayConstructor.SetElement(data, index, value);
                return new JSNumber(old);
            }
        }, 3);

        atomics.DefineMethod("compareExchange", (_, args) =>
        {
            var (data, index) = GetTypedArrayAndIndex(args);
            var expected = args.Length > 2 ? args[2].ToNumber() : 0;
            var replacement = args.Length > 3 ? args[3].ToNumber() : 0;
            lock (_lock)
            {
                var old = TypedArrayConstructor.GetElement(data, index);
                if (old == expected)
                    TypedArrayConstructor.SetElement(data, index, replacement);
                return new JSNumber(old);
            }
        }, 4);

        atomics.DefineMethod("isLockFree", (_, args) =>
        {
            var size = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            // 1, 2, 4 byte sizes are typically lock-free
            return JSValue.FromBool(size == 1 || size == 2 || size == 4);
        }, 1);

        realm.GlobalObject.Set(new JSString("Atomics"), atomics);
    }

    private static (TypedArrayConstructor.TypedArrayData data, int index) GetTypedArrayAndIndex(JSValue[] args)
    {
        if (args.Length < 2)
            throw new JSTypeError("Atomics methods require a typed array and an index");
        var data = TypedArrayConstructor.GetData(args[0])
            ?? throw new JSTypeError("First argument must be a typed array");
        var index = (int)args[1].ToNumber();
        return (data, index);
    }
}
