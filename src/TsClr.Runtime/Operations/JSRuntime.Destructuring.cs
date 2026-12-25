using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Operations;

public static partial class JSRuntime
{
    /// <summary>
    /// Where an array pattern (<c>const [a, b] = value</c>) is in its source. For an array whose iterator nobody has replaced it reads
    /// the elements, as that iterator would; otherwise it takes the steps of the iterator, without the result objects of next().
    /// </summary>
    private sealed class DestructuringCursor : JSObject
    {
        public JSArray? Array;
        public int Index;
        public JSValue Iterator;
        public JSValue Next;
        public bool Done;
    }

    private static DestructuringCursor CursorOf(JSValue cursor) => (DestructuringCursor)cursor.AsObject();

    /// <summary>GetIterator of an array pattern: next is read once, here</summary>
    public static JSValue Destructure(JSValue source)
    {
        if (source.AsArray() is { } array && Builtins.ArrayPrototype.IteratesAsUsual(array))
            return JSValue.FromObject(new DestructuringCursor { Array = array });
        var iterator = GetIterator(source);
        return JSValue.FromObject(new DestructuringCursor { Iterator = iterator, Next = iterator.TsClrGet("next") });
    }

    /// <summary>The next value, or undefined once the source has no more</summary>
    public static JSValue DestructureNext(JSValue cursor)
    {
        var state = CursorOf(cursor);
        if (state.Done) return JSValue.Undefined;
        if (state.Array is { } array)
        {
            // The length is read each time: a default value may change the array
            if (state.Index < array.ArrayLength) return array.GetIndex(state.Index++);
            state.Done = true;
            return JSValue.Undefined;
        }
        // A step that throws leaves the iterator as it is: it is not closed (§8.6.3)
        state.Done = true;
        if (!IteratorStep(state.Iterator, state.Next, out var value)) return JSValue.Undefined;
        state.Done = false;
        return value;
    }

    /// <summary>
    /// The source of a pattern of plain names, as <c>[key, value]</c>, where no code runs between the reads: an array whose iterator
    /// nobody has replaced is its own source, and anything else gets a cursor.
    /// </summary>
    public static JSValue DestructureNames(JSValue source)
        => source.AsArray() is { } array && Builtins.ArrayPrototype.IteratesAsUsual(array) ? source : Destructure(source);

    /// <summary>The value for the name at an index of such a pattern</summary>
    public static JSValue DestructureName(JSValue source, int index)
        => source.AsObject() is var from && from.GetType() == typeof(JSArray)
            ? System.Runtime.CompilerServices.Unsafe.As<JSArray>(from).GetIndex(index)
            : DestructureNext(source);

    /// <summary>The end of such a pattern</summary>
    public static JSValue DestructureNamesClose(JSValue source)
        => source.AsObject().GetType() == typeof(JSArray) ? JSValue.Undefined : DestructureClose(source);

    /// <summary>The values that are left, as an array, for <c>...rest</c></summary>
    public static JSValue DestructureRest(JSValue cursor)
    {
        var rest = Environment.Realm.Current.CreateArray();
        var state = CursorOf(cursor);
        while (!state.Done)
        {
            var value = DestructureNext(cursor);
            if (!state.Done) rest.Push(value);
        }
        return JSValue.FromObject(rest);
    }

    /// <summary>The end of the pattern: an iterator that still has values is closed</summary>
    public static JSValue DestructureClose(JSValue cursor)
    {
        var state = CursorOf(cursor);
        if (!state.Done && state.Array is null)
        {
            state.Done = true;
            IteratorClose(state.Iterator);
        }
        return JSValue.Undefined;
    }
}
