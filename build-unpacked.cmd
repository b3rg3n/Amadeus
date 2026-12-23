@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
if not exist "node_modules\.bin\electron-builder.cmd" (
    echo Missing dependencies. Run npm ci first.
    goto :failed
)

call npm run prepare:whisper || goto :failed
call npm run prepare:whisper:vulkan || goto :failed
call npm run build || goto :failed

rem Keep dist itself. Never clean a linked output directory or a running build.
pwsh -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $dir=[IO.Path]::GetFullPath((Join-Path $PWD.Path 'dist')); $running=Get-Process -Name Amadeus -ErrorAction SilentlyContinue; foreach ($p in $running) { if (!$p.Path -or $p.Path.StartsWith(($dir+'\'),[StringComparison]::OrdinalIgnoreCase)) { throw 'Close Amadeus before cleaning dist.' } }; [IO.Directory]::CreateDirectory($dir) | Out-Null; if ((Get-Item -LiteralPath $dir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing to clean linked dist.' }; Get-ChildItem -LiteralPath $dir -Force | Remove-Item -Recurse -Force" || goto :failed

call node_modules\.bin\electron-builder.cmd --win --dir --x64 --publish never || goto :failed
echo Ready: dist\win-unpacked\Amadeus.exe
popd
exit /b 0

:failed
echo Build failed.
popd
exit /b 1
