using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   Atomics.add(typedArray, index, value)
///   Atomics.load(typedArray, index)
///   Atomics.store(typedArray, index, value)
///   Atomics.compareExchange(typedArray, index, expected, replacement)
/// </summary>
[JSExport("Atomics")]
public static class AtomicsBindings
{
    private static readonly Lock Lock = new();

    public static double Add(JSValue[] args)
    {
        var (data, index) = GetTypedArrayAndIndex(args);
        lock (Lock)
        {
            var old = TypedArrayConstructor.GetElement(data, index);
            TypedArrayConstructor.SetElement(data, index, old + (args.Length > 2 ? args[2].ToNumber() : 0));
            return old;
        }
    }

    public static double Sub(JSValue[] args)
    {
        var (data, index) = GetTypedArrayAndIndex(args);
        lock (Lock)
        {
            var old = TypedArrayConstructor.GetElement(data, index);
            TypedArrayConstructor.SetElement(data, index, old - (args.Length > 2 ? args[2].ToNumber() : 0));
            return old;
        }
    }

    public static double And(JSValue[] args)
    {
        var (data, index) = GetTypedArrayAndIndex(args);
        lock (Lock)
        {
            var old = (int)TypedArrayConstructor.GetElement(data, index);
            TypedArrayConstructor.SetElement(data, index, old & (args.Length > 2 ? (int)args[2].ToNumber() : 0));
            return old;
        }
    }

    public static double Or(JSValue[] args)
    {
        var (data, index) = GetTypedArrayAndIndex(args);
        lock (Lock)
        {
            var old = (int)TypedArrayConstructor.GetElement(data, index);
            TypedArrayConstructor.SetElement(data, index, old | (args.Length > 2 ? (int)args[2].ToNumber() : 0));
            return old;
        }
    }

    public static double Xor(JSValue[] args)
    {
        var (data, index) = GetTypedArrayAndIndex(args);
        lock (Lock)
        {
            var old = (int)TypedArrayConstructor.GetElement(data, index);
            TypedArrayConstructor.SetElement(data, index, old ^ (args.Length > 2 ? (int)args[2].ToNumber() : 0));
            return old;
        }
    }

    public static double Load(JSValue[] args)
    {
        var (data, index) = GetTypedArrayAndIndex(args);
        lock (Lock) { return TypedArrayConstructor.GetElement(data, index); }
    }

    public static double Store(JSValue[] args)
    {
        var (data, index) = GetTypedArrayAndIndex(args);
        var value = args.Length > 2 ? args[2].ToNumber() : 0;
        lock (Lock) { TypedArrayConstructor.SetElement(data, index, value); return value; }
    }

    public static double Exchange(JSValue[] args)
    {
        var (data, index) = GetTypedArrayAndIndex(args);
        var value = args.Length > 2 ? args[2].ToNumber() : 0;
        lock (Lock)
        {
            var old = TypedArrayConstructor.GetElement(data, index);
            TypedArrayConstructor.SetElement(data, index, value);
            return old;
        }
    }

    public static double CompareExchange(JSValue[] args)
    {
        var (data, index) = GetTypedArrayAndIndex(args);
        var expected = args.Length > 2 ? args[2].ToNumber() : 0;
        var replacement = args.Length > 3 ? args[3].ToNumber() : 0;
        lock (Lock)
        {
            var old = TypedArrayConstructor.GetElement(data, index);
            if (old == expected) TypedArrayConstructor.SetElement(data, index, replacement);
            return old;
        }
    }

    public static bool IsLockFree(double size) => (int)size is 1 or 2 or 4;

    [JSIgnore]
    private static (TypedArrayConstructor.TypedArrayData data, int index) GetTypedArrayAndIndex(JSValue[] args)
    {
        if (args.Length < 2) throw new JSTypeError("Atomics methods require a typed array and an index");
        var data = TypedArrayConstructor.GetData(args[0]) ?? throw new JSTypeError("First argument must be a typed array");
        return (data, (int)args[1].ToNumber());
    }
}
