import { execFile } from 'node:child_process';
import { join } from 'node:path';
import type { Frame, Point } from './desktop';

// Only constants and validated integer coordinates enter the script. Image bytes use stdin.
const setup = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Pointer {
 // Video (YUV) and GDI (RGB) differ even on a static desktop. Compare luminance
 // and tolerate isolated chroma fringes, but reject changes across the target.
 public static bool Matches(System.Drawing.Bitmap a, System.Drawing.Bitmap b, int x, int y) {
   if (a.Size != b.Size) return false;
   int n=0, changed=0, total=0;
   for(int i=Math.Max(0,x-24);i<Math.Min(b.Width,x+25);i++)
    for(int j=Math.Max(0,y-24);j<Math.Min(b.Height,y+25);j++) {
     var p=a.GetPixel(i,j); var q=b.GetPixel(i,j);
     int r=p.R-q.R, g=p.G-q.G, blue=p.B-q.B;
     int delta=Math.Abs(30*r+59*g+11*blue)/100;
     total+=Math.Abs(r)+Math.Abs(g)+Math.Abs(blue);
     if(delta>14 || Math.Abs(r)+Math.Abs(g)+Math.Abs(blue)>100) changed++;
     n++;
    }
   return changed*100<=n*2 && total<=n*18;
 }
 [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
 [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h,uint flags);
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(System.Drawing.Point p);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
}
'@ -ReferencedAssemblies System.Drawing
[void][Pointer]::SetProcessDPIAware()
$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds

`;

function run(script: string, signal: AbortSignal, input = ''): Promise<string> {
  const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32','WindowsPowerShell','v1.0','powershell.exe');
  return new Promise((resolve, reject) => {
    const child = execFile(exe, ['-NoProfile','-NonInteractive','-Command',setup + script],
      { signal, windowsHide: true, timeout: 15000, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout) => error ? reject(error) : resolve(stdout.trim()));
    child.stdin?.on('error', reject).end(input);
  });
}

export async function click(frame: Frame, point: Point, signal: AbortSignal, mainHandle=0) {
  const {x,y} = point;
  if (![x,y,mainHandle].every(Number.isSafeInteger)) throw new Error('Invalid coordinates');
  const result = await run(`
$x=${x}; $y=${y}
$m=[IO.MemoryStream]::new([Convert]::FromBase64String([Console]::In.ReadToEnd()))
$old=[Drawing.Bitmap]::new($m)
if ($old.Size -ne $b.Size -or !$b.Contains($x,$y)) {exit 0}
$bmp=[Drawing.Bitmap]::new($b.Width,$b.Height,[Drawing.Imaging.PixelFormat]::Format32bppRgb)
$g=[Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen(0,0,0,0,$b.Size)
$g.Dispose()
if (![Pointer]::Matches($old,$bmp,$x,$y)) {exit 0}
$p=[Drawing.Point]::new($x,$y)
$h=[Pointer]::WindowFromPoint($p)
[uint32]$owner=0
[void][Pointer]::GetWindowThreadProcessId($h,[ref]$owner)
if (!$owner -or ($owner -eq ${process.pid} -and [Pointer]::GetAncestor($h,2).ToInt64() -ne ${mainHandle}) -or [Windows.Forms.Control]::ModifierKeys -ne 0 -or [Windows.Forms.Control]::MouseButtons -ne 0) {exit 0}
if (![Pointer]::SetCursorPos($x,$y) -or [Pointer]::WindowFromPoint($p) -ne $h -or [Windows.Forms.Cursor]::Position -ne $p) {exit 0}
[Pointer]::mouse_event(6,0,0,0,[UIntPtr]::Zero)
[Console]::Write('ok')`, signal, frame.png);
  return result === 'ok';
}
