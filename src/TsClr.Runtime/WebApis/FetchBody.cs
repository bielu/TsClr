using System.Text;
using System.Text.Json;
using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>What Request and Response share: a body that is read once, as text, JSON, bytes or a stream</summary>
[JSExport]
public abstract class FetchBody : JSObject
{
    private readonly byte[] _body = [];
    private readonly string? _type; // what a body of this kind is, unless the headers say it
    private readonly BodyStream? _arriving; // the body of a response from the network
    private JSValue _stream = JSValue.Undefined; // the body as a stream, when it was given as one or was asked for as one

    protected FetchBody(JSValue body)
    {
        if (body.IsObject && body.TsClrGet("getReader").IsCallable) _stream = body;
        else _body = BytesOf(body);
        _type = TypeOf(body);
    }

    private protected FetchBody(byte[] body) => _body = body;
    private protected FetchBody(BodyStream? body) => _arriving = body;

    public bool BodyUsed { get; private set; }

    protected void Describe(FetchHeaders headers)
    {
        if (_type != null && !headers.Has("content-type")) headers.Set("content-type", _type);
    }

    /// <summary>The content type of text and of search parameters; bytes have none</summary>
    internal static string? TypeOf(JSValue body) =>
        body.Type == JSType.String ? "text/plain;charset=UTF-8"
        : body.IsObject && body.AsObject() is UrlSearchParams ? "application/x-www-form-urlencoded;charset=UTF-8" : null;

    protected JSValue CopyOfBody()
    {
        if (BodyUsed) throw new JSTypeError("Cannot clone a body that has been read");
        if (_arriving != null) _ = Body; // as a stream from now on
        if (!_stream.IsUndefined)
        {
            if (!_stream.TsClrGet("tee").IsCallable) throw new JSTypeError("This stream cannot be read twice");
            var both = _stream.TsClrGet("tee").Call(_stream, []);
            _stream = both.TsClrGet("0");
            return both.TsClrGet("1");
        }
        return _body.Length == 0 ? JSValue.Null : JSValue.FromObject(Builtins.ArrayBuffer.WrapBuffer(Realm.Current, _body));
    }

    /// <summary>The bytes of a body or of a chunk of one: a typed array or ArrayBuffer as it is, anything else as text</summary>
    internal static byte[] BytesOf(JSValue value)
    {
        if (value.IsNullOrUndefined) return [];
        if (Builtins.TypedArrayConstructor.GetData(value) is { } data)
            return data.Buffer.AsSpan(data.ByteOffset, data.Length * data.BytesPerElement).ToArray();
        if (value.IsObject && Builtins.ArrayBuffer.HasBuffer(value.AsObject())) return Builtins.ArrayBuffer.GetBuffer(value.AsObject());
        return Encoding.UTF8.GetBytes(value.ToStringJS());
    }

    /// <summary>A promise of what <paramref name="convert"/> makes of the whole body, read from the stream if it is one</summary>
    private JSValue Consume(Func<byte[], JSValue> convert)
    {
        if (BodyUsed) return JSValue.FromObject(JSPromise.Rejected(new JSTypeError("Body is unusable: Body has already been read").ErrorValue));
        BodyUsed = true;
        if (_arriving != null && _stream.IsUndefined) return JSValue.FromObject(_arriving.ReadAll(convert));
        var result = new JSPromise();
        void Finish(byte[] bytes)
        {
            try { result.Resolve(convert(bytes)); }
            catch (JSException e) { result.Reject(e.ErrorValue); }
        }

        if (_stream.IsUndefined)
        {
            Finish(_body);
            return JSValue.FromObject(result);
        }

        var all = new MemoryStream();
        var reader = _stream.TsClrGet("getReader").Call(_stream, []);
        var fail = new JSNativeFunction((_, args) =>
        {
            result.Reject(args.Length > 0 ? args[0] : JSValue.Undefined);
            return JSValue.Undefined;
        });
        void ReadNext() => JSPromise.Resolved(reader.TsClrGet("read").Call(reader, [])).Then(JSValue.FromObject(new JSNativeFunction((_, args) =>
        {
            if (args[0].TsClrGet("done").ToBoolean()) Finish(all.ToArray());
            else
            {
                all.Write(BytesOf(args[0].TsClrGet("value")));
                ReadNext();
            }
            return JSValue.Undefined;
        })), JSValue.FromObject(fail));
        ReadNext();
        return JSValue.FromObject(result);
    }

    /// <summary>The body as a ReadableStream, or null</summary>
    public JSValue Body
    {
        get
        {
            if (!_stream.IsUndefined) return _stream;
            if (_arriving == null && _body.Length == 0) return JSValue.Null;
            return _stream = (_arriving ?? new BodyStream(new MemoryStream(_body), CancellationToken.None, () => JSValue.Undefined)).ToReadableStream();
        }
    }

    public JSValue Text() => Consume(bytes => JSValue.FromString(Encoding.UTF8.GetString(bytes)));

    public JSValue Json() => Consume(bytes =>
    {
        try { return FetchApi.ParseJson(Encoding.UTF8.GetString(bytes)); }
        catch (JsonException e) { throw new JSSyntaxError(e.Message); }
    });

    public JSValue Bytes() => Consume(BodyStream.Uint8Array);

    public JSValue ArrayBuffer() => Consume(bytes => Builtins.ArrayBuffer.WrapBuffer(Realm.Current, bytes));
}
