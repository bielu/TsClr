using TsClr.Runtime.Globals;
using System.Globalization;
using System.Runtime.InteropServices;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// Navigator object bindings — provides browser-like navigator properties.
/// Installed as the "navigator" global object.
/// </summary>
[JSExport("navigator")]
public static class NavigatorBindings
{
    [JSExport("userAgent")] public static string UserAgent => "TsClr/1.0; Runtime=" + RuntimeInformation.FrameworkDescription;
    [JSExport("language")] public static string Language => CultureInfo.CurrentCulture.Name;
    [JSExport("hardwareConcurrency")] public static double HardwareConcurrency => global::System.Environment.ProcessorCount;
    [JSExport("platform")] public static string Platform => "dotnet";
    [JSExport("onLine")] public static bool OnLine => true;
}
