using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
/// Node.js stream module — EventEmitter-based streams.
/// </summary>

/// <summary>
/// Base Stream class — equivalent to Node's require("stream").
/// Extends EventEmitter so Stream.call(this) works for inheriting.
/// </summary>
[JSExport("Stream", Module = "stream")]
public class NodeStream : EventEmitter { }

[JSExport("Readable", Module = "stream")]
public class NodeReadable : EventEmitter
{
    private readonly List<JSValue> _buffer = new();
    private readonly List<JSValue> _pipeDestinations = new();
    private bool _ended;
    private bool _flowing;
    private bool _destroyed;
    private string _encoding = "utf-8";

    public bool Readable => !_ended && !_destroyed;
    public bool ReadableEnded => _ended;
    public bool ReadableFlowing => _flowing;

    public JSValue Read(JSValue[] args)
    {
        if (_buffer.Count == 0) return JSValue.Null;
        var chunk = _buffer[0];
        _buffer.RemoveAt(0);
        return chunk;
    }

    public override EventEmitter On(string eventName, JSValue fn)
    {
        base.On(eventName, fn);
        if (eventName == "data")
        {
            _flowing = true;
            FlushBuffer();
        }
        return this;
    }

    public new EventEmitter AddListener(string eventName, JSValue fn) => On(eventName, fn);

    public NodeReadable Pause()
    {
        _flowing = false;
        return this;
    }

    public NodeReadable Resume()
    {
        _flowing = true;
        FlushBuffer();
        return this;
    }

    public NodeReadable SetEncoding(string encoding)
    {
        _encoding = encoding;
        return this;
    }

    public NodeReadable Unpipe(JSValue[] args)
    {
        if (args.Length > 0 && !args[0].IsNullOrUndefined)
        {
            // Remove specific destination and emit 'unpipe' on it
            var dest = args[0];
            if (_pipeDestinations.Remove(dest))
                dest.TsClrGet("emit").Call(dest, [JSValue.FromString("unpipe"), JSValue.FromObject(this)]);
        }
        else
        {
            // Remove all pipe destinations, emit 'unpipe' on each
            foreach (var dest in _pipeDestinations.ToArray())
                dest.TsClrGet("emit").Call(dest, [JSValue.FromString("unpipe"), JSValue.FromObject(this)]);
            _pipeDestinations.Clear();
        }
        return this;
    }

    public NodeReadable Pipe(JSValue[] args)
    {
        var dest = args.Length > 0 ? args[0] : JSValue.Undefined;
        _pipeDestinations.Add(dest);
        // Listen for 'data' and write to dest
        On("data", JSValue.FromObject(new JSNativeFunction((_, a) =>
        {
            var chunk = a.Length > 0 ? a[0] : JSValue.Undefined;
            dest.TsClrGet("write").Call(dest, [chunk]);
            return JSValue.Undefined;
        })));
        On("end", JSValue.FromObject(new JSNativeFunction((_, _a) =>
        {
            dest.TsClrGet("end").Call(dest);
            return JSValue.Undefined;
        })));
        dest.TsClrGet("emit").Call(dest, [JSValue.FromString("pipe"), JSValue.FromObject(this)]);
        return this;
    }

    public void Destroy(JSValue[] args)
    {
        if (_destroyed) return;
        _destroyed = true;
        if (args.Length > 0)
            Emit([JSValue.FromString("error"), args[0]]);
        Emit([JSValue.FromString("close")]);
    }

    // Internal: push data into the readable buffer (used by subclasses or runtime)
    [JSIgnore]
    public void Push(JSValue chunk)
    {
        if (chunk.IsNull)
        {
            _ended = true;
            Emit([JSValue.FromString("end")]);
            return;
        }
        _buffer.Add(chunk);
        Emit([JSValue.FromString("readable")]);
        if (_flowing) FlushBuffer();
    }

    private void FlushBuffer()
    {
        while (_buffer.Count > 0 && _flowing)
        {
            var chunk = _buffer[0];
            _buffer.RemoveAt(0);
            Emit([JSValue.FromString("data"), chunk]);
        }
    }
}

[JSExport("Writable", Module = "stream")]
public class NodeWritable : EventEmitter
{
    private bool _ended;
    private bool _finished;
    private bool _destroyed;
    private bool _corked;
    private readonly List<JSValue> _corkedChunks = new();

    public bool Writable => !_ended && !_destroyed;
    public bool WritableEnded => _ended;
    public bool WritableFinished => _finished;

    public bool Write(JSValue[] args)
    {
        if (_ended || _destroyed) return false;
        var chunk = args.Length > 0 ? args[0] : JSValue.Undefined;
        var callback = args.Length > 1 && args[^1].IsCallable ? args[^1] : JSValue.Undefined;

        if (_corked)
        {
            _corkedChunks.Add(chunk);
        }
        else
        {
            DoWrite(chunk);
        }

        if (callback.IsCallable)
            callback.Call(JSValue.Undefined);
        return true;
    }

    public void End(JSValue[] args)
    {
        if (args.Length > 0 && !args[0].IsCallable)
            Write(args);
        _ended = true;
        if (_corked) Uncork();
        _finished = true;
        Emit([JSValue.FromString("finish")]);
        Emit([JSValue.FromString("close")]);
    }

    public void Cork() { _corked = true; }

    public void Uncork()
    {
        _corked = false;
        foreach (var chunk in _corkedChunks)
            DoWrite(chunk);
        _corkedChunks.Clear();
    }

    public void Destroy(JSValue[] args)
    {
        if (_destroyed) return;
        _destroyed = true;
        if (args.Length > 0)
            Emit([JSValue.FromString("error"), args[0]]);
        Emit([JSValue.FromString("close")]);
    }

    [JSIgnore]
    protected virtual void DoWrite(JSValue chunk)
    {
        // Base implementation does nothing — subclasses override
    }
}

[JSExport("Duplex", Module = "stream")]
public class NodeDuplex : EventEmitter
{
    // Combines Readable + Writable — simplified implementation
    private readonly NodeReadable _readable = new();
    private readonly NodeWritable _writable = new();

    public bool Readable => _readable.Readable;
    public bool Writable => _writable.Writable;

    public JSValue Read(JSValue[] args) => _readable.Read(args);
    public bool Write(JSValue[] args) => _writable.Write(args);
    public void End(JSValue[] args) => _writable.End(args);
    public void Destroy(JSValue[] args) { _readable.Destroy(args); _writable.Destroy(args); }
}

[JSExport("Transform", Module = "stream")]
public class NodeTransform : NodeDuplex
{
    // Transform is a Duplex where writing triggers a transform then pushes to readable
    // Subclasses implement _transform via the 'transform' event or override
}

// Module-level utility functions
[JSExport(Module = "stream")]
public static class StreamUtils
{
    public static void Pipeline(JSValue[] args)
    {
        // pipeline(source, ...transforms, dest[, callback])
        if (args.Length < 2) return;
        var callback = args[^1].IsCallable ? args[^1] : JSValue.Undefined;
        var streams = callback.IsCallable ? args[..^1] : args;

        // Pipe each stream to the next
        for (int i = 0; i < streams.Length - 1; i++)
        {
            var src = streams[i];
            var dest = streams[i + 1];
            src.TsClrGet("pipe").Call(src, [dest]);
        }

        // Listen for errors on all streams
        var errorHandler = JSValue.FromObject(new JSNativeFunction((_, a) =>
        {
            if (callback.IsCallable)
                callback.Call(JSValue.Undefined, a);
            return JSValue.Undefined;
        }));
        foreach (var s in streams)
            s.TsClrGet("on").Call(s, [JSValue.FromString("error"), errorHandler]);

        // Listen for finish on the last stream
        var last = streams[^1];
        last.TsClrGet("on").Call(last, [JSValue.FromString("finish"), JSValue.FromObject(new JSNativeFunction((_, _a) =>
        {
            if (callback.IsCallable)
                callback.Call(JSValue.Undefined);
            return JSValue.Undefined;
        }))]);
    }

    public static void Finished(JSValue[] args)
    {
        if (args.Length < 2) return;
        var stream = args[0];
        var callback = args[1];

        stream.TsClrGet("on").Call(stream, [JSValue.FromString("end"), callback]);
        stream.TsClrGet("on").Call(stream, [JSValue.FromString("finish"), callback]);
        stream.TsClrGet("on").Call(stream, [JSValue.FromString("error"), callback]);
    }
}
