using TsClr.Runtime.CilBinding;

namespace TsClr.Node;

/// <summary>
///   import dc from "node:diagnostics_channel";
///   dc.subscribe("name", (message, name) => …); dc.channel("name").publish(message)
/// Without tracingChannel, which libraries look for before they use it: Node has had it only since version 18.19.
/// </summary>
[JSExport(Module = "diagnostics_channel")]
public static class DiagnosticsChannel
{
    private static readonly Dictionary<string, Channel> Channels = [];

    [JSExport("channel")]
    public static Channel ChannelOf(string name) =>
        Channels.TryGetValue(name, out var channel) ? channel : Channels[name] = new Channel(name);

    public static bool HasSubscribers(string name) => Channels.TryGetValue(name, out var channel) && channel.HasSubscribers;

    public static void Subscribe(string name, JSValue onMessage) => ChannelOf(name).Subscribe(onMessage);

    public static bool Unsubscribe(string name, JSValue onMessage) => ChannelOf(name).Unsubscribe(onMessage);

    [JSExport]
    public class Channel : JSObject
    {
        private readonly List<JSValue> _subscribers = [];

        internal Channel(string name) => Name = name;

        public string Name { get; }

        public bool HasSubscribers => _subscribers.Count > 0;

        public void Publish(JSValue message)
        {
            foreach (var subscriber in _subscribers.ToArray()) subscriber.Call(JSValue.Undefined, [message, JSValue.FromString(Name)]);
        }

        public void Subscribe(JSValue onMessage) => _subscribers.Add(onMessage);

        public bool Unsubscribe(JSValue onMessage)
        {
            var index = _subscribers.FindIndex(subscriber => Runtime.Operations.JSRuntime.StrictEquals(subscriber, onMessage));
            if (index >= 0) _subscribers.RemoveAt(index);
            return index >= 0;
        }
    }
}
