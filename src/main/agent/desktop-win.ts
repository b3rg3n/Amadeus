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
 [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(System.Drawing.Point p);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
}
'@ -ReferencedAssemblies System.Drawing
[void][Pointer]::SetProcessDPIAware()
$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp=[Drawing.Bitmap]::new($b.Width,$b.Height)
$g=[Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen(0,0,0,0,$b.Size)
$g.Dispose()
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

export async function capture(signal: AbortSignal): Promise<Frame> {
  const { nativeImage } = await import('electron');
  const png = await run(`
$m=[IO.MemoryStream]::new()
$bmp.Save($m,[Drawing.Imaging.ImageFormat]::Png)
[Console]::Write([Convert]::ToBase64String($m.ToArray()))`, signal);
  const full = nativeImage.createFromBuffer(Buffer.from(png,'base64'));
  if (full.isEmpty()) throw new Error('Capture failed');
  const size = full.getSize();
  const scale = Math.min(1,1600/size.width,1200/size.height);
  const image = full.resize({width:Math.round(size.width*scale),height:Math.round(size.height*scale)});
  return { ...image.getSize(), original:size, png, url:'data:image/jpeg;base64,' + image.toJPEG(85).toString('base64') };
}

export async function click(frame: Frame, point: Point, signal: AbortSignal) {
  const {x,y} = point;
  if (![x,y].every(Number.isSafeInteger)) throw new Error('Invalid coordinates');
  const result = await run(`
$x=${x}; $y=${y}
$m=[IO.MemoryStream]::new([Convert]::FromBase64String([Console]::In.ReadToEnd()))
$old=[Drawing.Bitmap]::new($m)
if ($old.Size -ne $bmp.Size -or !$b.Contains($x,$y)) {exit 0}
for ($i=[Math]::Max(0,$x-24); $i -lt [Math]::Min($b.Width,$x+25); $i++) {
 for ($j=[Math]::Max(0,$y-24); $j -lt [Math]::Min($b.Height,$y+25); $j++) {
  if ($old.GetPixel($i,$j).ToArgb() -ne $bmp.GetPixel($i,$j).ToArgb()) {exit 0}
 }
}
$p=[Drawing.Point]::new($x,$y)
$h=[Pointer]::WindowFromPoint($p)
[uint32]$owner=0
[void][Pointer]::GetWindowThreadProcessId($h,[ref]$owner)
if (!$owner -or $owner -eq ${process.pid} -or [Windows.Forms.Control]::ModifierKeys -ne 0 -or [Windows.Forms.Control]::MouseButtons -ne 0) {exit 0}
if (![Pointer]::SetCursorPos($x,$y) -or [Pointer]::WindowFromPoint($p) -ne $h -or [Windows.Forms.Cursor]::Position -ne $p) {exit 0}
[Pointer]::mouse_event(6,0,0,0,[UIntPtr]::Zero)
[Console]::Write('ok')`, signal, frame.png);
  return result === 'ok';
}
