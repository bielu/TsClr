using TsClr.Runtime.Globals;
using System.Globalization;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// Navigator object bindings — provides browser-like navigator properties.
/// Installed as the "navigator" global object.
/// </summary>
[JSScope("navigator")]
public static class NavigatorBindings
{
    [JSProperty("userAgent")] public static string UserAgent => "TsClr/1.0";
    [JSProperty("language")] public static string Language => CultureInfo.CurrentCulture.Name;
    [JSProperty("hardwareConcurrency")] public static double HardwareConcurrency => global::System.Environment.ProcessorCount;
    [JSProperty("platform")] public static string Platform => "dotnet";
    [JSProperty("onLine")] public static bool OnLine => true;
}
