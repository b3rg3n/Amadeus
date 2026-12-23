$ErrorActionPreference = 'Stop'
$destination = Join-Path $PSScriptRoot '../whisper'
$model = 'ggml-base-q5_1.bin'
$version = '5eaee0cc9024eb9e9a99469199920c8b7f5cb9ec'
$revision = '5359861c739e955e79d9a303bcbc70fb988958b1'
$modelSha = '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898'
$licenseSha = '94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d'
$modelPath = Join-Path $destination $model
$licensePath = Join-Path $destination 'LICENSE-whisper.txt'
if ((Test-Path $modelPath) -and (Test-Path $licensePath) -and (Get-FileHash $modelPath).Hash -eq $modelSha -and (Get-FileHash $licensePath).Hash -eq $licenseSha) { exit 0 }

function Get-VerifiedFile($Url, $Path, $Digest) {
    curl.exe --fail --silent --show-error --location --output $Path $Url
    if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $Path).Hash -ne $Digest) {
        throw "Не удалось проверить загрузку: $Url"
    }
}

$temp = New-Item -ItemType Directory (Join-Path ([System.IO.Path]::GetTempPath()) ('amadeus-whisper-' + [guid]::NewGuid()))
try {
    $weights = Join-Path $temp.FullName $model
    Get-VerifiedFile "https://huggingface.co/ggerganov/whisper.cpp/resolve/$revision/$model" $weights $modelSha
    $license = Join-Path $temp.FullName 'LICENSE-whisper.txt'
    Get-VerifiedFile "https://raw.githubusercontent.com/ggml-org/whisper.cpp/$version/LICENSE" $license $licenseSha
    New-Item -ItemType Directory -Force $destination | Out-Null
    Copy-Item -LiteralPath $weights,$license -Destination $destination -Force
} finally {
    Remove-Item -LiteralPath $temp.FullName -Recurse -Force
}
