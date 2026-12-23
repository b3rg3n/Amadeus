param([switch]$Force)
$ErrorActionPreference = 'Stop'
$commit = '5eaee0cc9024eb9e9a99469199920c8b7f5cb9ec' # b5907
$destination = Join-Path $PSScriptRoot '../whisper/vulkan'
$cpu = Join-Path $destination '../cpu'
$marker = Join-Path $destination 'b5907-vulkan-3'
$hasBuild = (Test-Path $marker) -and (Test-Path "$destination/ggml-vulkan.dll") -and (Test-Path "$destination/whisper-cli.exe") -and (Test-Path "$destination/whisper-devices.exe") -and (Test-Path "$cpu/whisper-cli.exe") -and (Test-Path "$cpu/whisper-worker.exe") -and (Test-Path "$destination/whisper-worker.exe")
$runtime = @('msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll')
$missingRuntime = $runtime | Where-Object { !(Test-Path "$destination/$_") -or !(Test-Path "$cpu/$_") }
if (!$Force -and $hasBuild -and !$missingRuntime) { exit 0 }

$vswhere = "${env:ProgramFiles(x86)}/Microsoft Visual Studio/Installer/vswhere.exe"
$visualStudio = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$visualStudio) { throw 'Для сборки нужны Visual Studio C++ и распространяемые библиотеки MSVC x64.' }
Import-Module "$visualStudio/Common7/Tools/Microsoft.VisualStudio.DevShell.dll"
Enter-VsDevShell -VsInstallPath $visualStudio -SkipAutomaticLocation -DevCmdArguments '-arch=x64 -host_arch=x64' | Out-Null
$crt = Get-ChildItem "$env:VCToolsRedistDir/x64" -Directory -Filter 'Microsoft.VC*.CRT' | Select-Object -First 1
if (!$crt) { throw 'Не найдены распространяемые библиотеки MSVC x64.' }

function Copy-Runtime($target) {
    foreach ($name in $runtime) { Copy-Item -LiteralPath (Join-Path $crt.FullName $name) -Destination $target -Force }
}

if (!$Force -and $hasBuild) {
    Copy-Runtime $cpu
    Copy-Runtime $destination
    exit 0
}
if (!(Test-Path "$env:VULKAN_SDK/Bin/glslc.exe")) {
    throw 'Для сборки установите Vulkan SDK (Visual Studio C++ и CMake также необходимы) и задайте VULKAN_SDK. В готовом Amadeus SDK не нужен.'
}

if (!(Get-Command ninja -ErrorAction SilentlyContinue)) { throw 'Для сборки нужен Ninja в PATH.' }

$temp = New-Item -ItemType Directory (Join-Path ([IO.Path]::GetTempPath()) ('awv-' + [guid]::NewGuid().ToString('N').Substring(0, 8)))
try {
    $zip = Join-Path $temp.FullName 'source.zip'
    curl.exe -fsSL "https://codeload.github.com/ggml-org/whisper.cpp/zip/$commit" -o $zip
    if ($LASTEXITCODE -or (Get-FileHash $zip).Hash -ne '57B04E08778680FC59979126EC9159D90E6771F918296A7DD6019F7156463529') { throw 'Не удалось проверить исходники whisper.cpp.' }
    Expand-Archive $zip -DestinationPath $temp.FullName
    $source = Join-Path $temp.FullName "whisper.cpp-$commit"
    $build = Join-Path $temp.FullName 'build'
    Copy-Item "$PSScriptRoot/whisper-devices.cpp","$PSScriptRoot/whisper-worker.cpp","$PSScriptRoot/whisper-parent.h" "$source/examples/cli/"
    # Arguments come from a UTF-8 response file. Whisper opens model paths as UTF-8
    # internally; the CLI's redundant preflight uses the Windows ANSI code page.
    $cli = Join-Path $source 'examples/cli/cli.cpp'
    $code = Get-Content -LiteralPath $cli -Raw
    $needle = 'if (!is_file_exist(params.model.c_str())) {'
    if (!$code.Contains($needle)) { throw 'Не найдена проверка пути в CLI.' }
    $code = $code.Replace($needle, 'if (!std::filesystem::is_regular_file(std::filesystem::u8path(params.model))) {')
    $code = $code.Replace('int main(int argc, char ** argv) {', "int main(int argc, char ** argv) {`n    if (!whisper_watch_parent()) return 1;")
    Set-Content -LiteralPath $cli -Value ("#include <filesystem>`n#include `"whisper-parent.h`"`n" + $code) -Encoding utf8NoBOM
    @'

add_executable(whisper-devices whisper-devices.cpp)
target_link_libraries(whisper-devices PRIVATE ggml)
add_executable(whisper-worker whisper-worker.cpp)
target_link_libraries(whisper-worker PRIVATE whisper ggml)
target_compile_features(whisper-worker PRIVATE cxx_std_17)
target_compile_features(whisper-cli PRIVATE cxx_std_17)
'@ | Add-Content "$source/examples/cli/CMakeLists.txt"
    cmake -S $source -B $build -G Ninja -DCMAKE_BUILD_TYPE=Release -DGGML_VULKAN=ON -DGGML_BACKEND_DL=ON -DBUILD_SHARED_LIBS=ON -DGGML_CPU_ALL_VARIANTS=ON -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF
    if ($LASTEXITCODE) { throw 'Не удалось настроить сборку Vulkan.' }
    cmake --build $build --config Release --parallel 4 --target whisper-cli whisper-devices whisper-worker ggml-vulkan ggml-cpu-x64
    if ($LASTEXITCODE) { throw 'Не удалось собрать whisper.cpp с Vulkan.' }
    $bin = Join-Path $build 'bin'
    New-Item -ItemType Directory -Force $destination,$cpu | Out-Null
    Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue
    Get-ChildItem $bin | Where-Object Name -Match '^(whisper-(cli|devices|worker)\.exe|whisper\.dll|ggml.*\.dll)$' | Copy-Item -Destination $destination -Force
    Get-ChildItem $bin | Where-Object Name -Match '^(whisper-(cli|worker)\.exe|whisper\.dll|ggml(?!-vulkan).*\.dll)$' | Copy-Item -Destination $cpu -Force
    Copy-Runtime $cpu
    Copy-Runtime $destination
    New-Item -ItemType File -Force $marker | Out-Null
} finally {
    Remove-Item -LiteralPath $temp.FullName -Recurse -Force
}
