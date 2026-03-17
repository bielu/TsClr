.assembly extern System.Runtime
{
  .publickeytoken = (B0 3F 5F 7F 11 D5 0A 3A)
}

.assembly extern System.Console
{
  .publickeytoken = (B0 3F 5F 7F 11 D5 0A 3A)
}

.assembly TsClrOutput
{
  .ver 1:0:0:0
}

.module TsClrOutput.dll

.class public auto ansi beforefieldinit TsClr.Program
  extends [System.Runtime]System.Object
{
  .method public hidebysig static void Main(string[] args) cil managed
  {
    .entrypoint
    .maxstack 8

    ldstr "Hello, World from TypeScript on .NET!"
    call void [System.Console]System.Console::WriteLine(string)
    ret
  }
}