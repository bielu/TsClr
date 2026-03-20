namespace TsClr.Runtime;

/// <summary>
/// Marks a class as a compiled JavaScript/TypeScript module.
/// Used by the module resolver to identify module types in external assemblies.
/// </summary>
[AttributeUsage(AttributeTargets.Class)]
public class CompiledModuleAttribute : Attribute { }
