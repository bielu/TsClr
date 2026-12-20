using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>The methods of typed arrays that move elements, that return a changed copy, and that go from the end to the start</summary>
public partial class TypedArrayConstructor
{
    private static void InstallCopiesAndSearches(JSObject proto, string name, int bytesPerElement)
    {
        proto.DefineMethod("copyWithin", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var target = Position(args, 0, 0, data.Length);
            var start = Position(args, 1, 0, data.Length);
            var end = Position(args, 2, data.Length, data.Length);
            var count = Math.Min(end - start, data.Length - target);
            if (count > 0)
                Buffer.BlockCopy(data.Buffer, data.ByteOffset + start * bytesPerElement, data.Buffer, data.ByteOffset + target * bytesPerElement, count * bytesPerElement);
            return thisArg;
        }, 2);

        JSValue Copy(JSValue source)
        {
            var data = GetDataOrThrow(source);
            var bytes = data.Buffer.AsSpan(data.ByteOffset, data.Length * bytesPerElement).ToArray();
            return BuildObject(Environment.Realm.Current, proto, name, bytesPerElement, new TypedArrayData(bytes, 0, data.Length, bytesPerElement, name));
        }
        proto.DefineMethod("toReversed", (thisArg, args) => ReverseImpl(Copy(thisArg), args));
        proto.DefineMethod("toSorted", (thisArg, args) => SortImpl(Copy(thisArg), args), 1);
        proto.DefineMethod("with", (thisArg, args) =>
        {
            var length = GetDataOrThrow(thisArg).Length;
            var index = args.Length > 0 ? Integer(args[0]) : 0;
            if (index < 0) index += length;
            if (index < 0 || index >= length) throw new JSRangeError("Invalid typed array index");
            var copy = Copy(thisArg);
            SetValue(GetDataOrThrow(copy), (int)index, args.Length > 1 ? args[1] : JSValue.Undefined);
            return copy;
        }, 2);

        proto.DefineMethod("findLast", (thisArg, args) => FindLast(thisArg, args) is var i and >= 0 ? GetValue(GetDataOrThrow(thisArg), i) : JSValue.Undefined, 1);
        proto.DefineMethod("findLastIndex", (thisArg, args) => JSNumber.Create(FindLast(thisArg, args)), 1);
        proto.DefineMethod("lastIndexOf", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var from = args.Length > 1 ? Integer(args[1]) : data.Length - 1;
            if (from < 0) from += data.Length;
            for (var i = (int)Math.Min(from, data.Length - 1); i >= 0; i--)
                if (Operations.JSRuntime.StrictEquals(GetValue(data, i), args.Length > 0 ? args[0] : JSValue.Undefined)) return JSNumber.Create(i);
            return JSNumber.Create(-1);
        }, 1);
        proto.DefineMethod("reduceRight", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var i = data.Length - 1;
            if (args.Length < 2 && i < 0) throw new JSTypeError("Reduce of empty typed array with no initial value");
            var result = args.Length > 1 ? args[1] : GetValue(data, i--);
            for (; i >= 0; i--) result = args[0].Call(JSValue.Undefined, [result, GetValue(data, i), JSNumber.Create(i), thisArg]);
            return result;
        }, 1);
    }

    private static int FindLast(JSValue thisArg, JSValue[] args)
    {
        var data = GetDataOrThrow(thisArg);
        var i = data.Length - 1;
        while (i >= 0 && !args[0].Call(args.Length > 1 ? args[1] : JSValue.Undefined, GetValue(data, i), JSNumber.Create(i), thisArg).ToBoolean()) i--;
        return i;
    }

    /// <summary>An argument that is a position: from the end if negative, and inside the array</summary>
    private static int Position(JSValue[] args, int argument, int otherwise, int length)
    {
        if (args.Length <= argument || args[argument].IsUndefined) return otherwise;
        var position = Integer(args[argument]);
        return (int)Math.Clamp(position < 0 ? position + length : position, 0, length);
    }

    private static double Integer(JSValue value) => value.ToNumber() is var number && double.IsNaN(number) ? 0 : Math.Truncate(number);
}
