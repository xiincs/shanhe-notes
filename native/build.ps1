param(
  [switch]$WindowsOnly,
  [string]$Site = $env:VITE_NOTES_SITE,
  [string]$MakeNsis = "makensis.exe",
  [string]$Tools = "$env:LOCALAPPDATA\ShanheBuild",
  [string]$Output = "$PSScriptRoot\..\dist-native",
  [string]$AndroidJar = "$Tools\platform\android-35\android.jar",
  [string]$BuildTools = "$Tools\tools\android-15",
  [string]$WebView = "$Tools\webview",
  [string]$Keystore = "$Tools\shanhe-debug.jks"
)
$ErrorActionPreference = 'Stop'
function Assert-NativeBuild {
  if ($LASTEXITCODE -ne 0) {throw "Build command failed with status $LASTEXITCODE"}
}
Push-Location "$PSScriptRoot\.."
try {
  if (!$Site -or $Site -cnotmatch '^https://[a-z0-9.-]+(:[0-9]+)?$' -or ([uri]$Site).Authority -cne $Site.Substring(8)) {
    throw 'Set VITE_NOTES_SITE to a canonical HTTPS origin without trailing slash'
  }
  $env:VITE_NOTES_SITE = $Site
  $Output = (New-Item -ItemType Directory -Force -Path $Output).FullName
  $tmp = Join-Path $Tools ("build-" + [guid]::NewGuid().ToString("N"))
  $win = Join-Path $Output 'ShanheNotes'
  foreach($dir in "$tmp\classes","$tmp\res\drawable-nodpi","$tmp\dex",$win) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
  }
  node scripts/client-icons.mjs
  Assert-NativeBuild
  pnpm exec vite build --mode device --outDir "$win\web" --emptyOutDir
  Assert-NativeBuild
  $fw = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
  foreach($library in "Core","WinForms") {
    Copy-Item -LiteralPath "$WebView\lib\net462\Microsoft.Web.WebView2.$library.dll" -Destination $win
  }
  Copy-Item -LiteralPath "$WebView\runtimes\win-x64\native\WebView2Loader.dll" -Destination $win
  Copy-Item -LiteralPath "$WebView\LICENSE.txt","$WebView\NOTICE.txt" -Destination $win
  node scripts/windows-icon.mjs "$tmp\notes.ico"
  Assert-NativeBuild
  node scripts/windows-icon.mjs "$tmp\setup.ico" public/brand.svg native/windows/install-badge.svg
  Assert-NativeBuild
  node scripts/windows-icon.mjs "$tmp\markdown.ico" native\windows\markdown.svg
  Assert-NativeBuild
  & "$fw\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$win\ShanheNotes.exe" "/win32icon:$tmp\notes.ico" /win32manifest:native\windows\app.manifest /reference:System.Windows.Forms.dll,System.Drawing.dll,System.Web.Extensions.dll "/reference:$win\Microsoft.Web.WebView2.Core.dll" "/reference:$win\Microsoft.Web.WebView2.WinForms.dll" native\windows\Shanhe.cs
  Assert-NativeBuild
  Compress-Archive -LiteralPath $win -DestinationPath "$Output\ShanheNotes-Windows-x64.zip" -Force

  & $MakeNsis /V2 "/DBUNDLE=$win" "/DOUTPUT=$tmp" "/DICON_FILE=$tmp\notes.ico" "/DDOC_ICON=$tmp\markdown.ico" native\windows\setup.nsi
  Assert-NativeBuild
  # Windows PowerShell strips the quotes in SVG attributes passed via node -e.
  @'
import { Resvg } from '@resvg/resvg-js'
import { readFileSync, writeFileSync } from 'node:fs'
for (const [name, width] of [['brand', 320], ['notes-wordmark', 640]]) {
  const svg = readFileSync('public/' + name + '.svg', 'utf8').replace('<svg ', '<svg fill="#1f2329" ')
  const image = new Resvg(svg, { fitTo: { mode: 'width', value: width } })
  writeFileSync(process.argv[2] + '/' + name + '.png', image.render().asPng())
}
'@ | node --input-type=module - $tmp
  Assert-NativeBuild
  $wpf = "$fw\WPF"
  & "$fw\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 `
    "/out:$Output\ShanheNotes-Setup-x64.exe" "/win32icon:$tmp\setup.ico" /win32manifest:native\windows\app.manifest `
    "/reference:$wpf\PresentationCore.dll,$wpf\PresentationFramework.dll,$wpf\WindowsBase.dll" /reference:System.Xaml.dll,System.Windows.Forms.dll `
    "/resource:$tmp\payload.exe,payload" "/resource:$tmp\brand.png,Logo" "/resource:$tmp\notes-wordmark.png,Wordmark" `
    /resource:native\windows\Setup.xaml,layout native\windows\Setup.cs
  Assert-NativeBuild
  if ($WindowsOnly) { return }

  Copy-Item -LiteralPath "$win\web\notes-192.png" -Destination "$tmp\res\drawable-nodpi\notes.png"
  Copy-Item -Path "native/android/res/*" -Destination "$tmp/res" -Recurse
  & "$BuildTools\aapt2.exe" compile --dir "$tmp\res" -o "$tmp\res.zip"
  Assert-NativeBuild
  Copy-Item -LiteralPath "$win\web" -Destination "$tmp\assets" -Recurse
  & "$BuildTools\aapt2.exe" link --java "$tmp/generated" -I $AndroidJar --manifest native/android/AndroidManifest.xml -o "$tmp\bundle.apk" "$tmp\res.zip"
  Assert-NativeBuild
  $java = 'package io.github.xiincs.shanhe.notes; final class SyncSite { static final String AUTHORITY = "' + ([uri]$Site).Authority + '"; }'
  Set-Content -LiteralPath "$tmp/SyncSite.java" -Value $java -Encoding ASCII
  & javac.exe -encoding UTF-8 -source 8 -target 8 -bootclasspath "$BuildTools\core-lambda-stubs.jar;$AndroidJar" -d "$tmp\classes" native/android/Notebook.java "$tmp/SyncSite.java" "$tmp/generated/io/github/xiincs/shanhe/notes/R.java"
  Assert-NativeBuild
  & jar.exe cf "$tmp\classes.jar" -C "$tmp\classes" .
  Assert-NativeBuild
  & java.exe -cp "$BuildTools\lib\d8.jar" com.android.tools.r8.D8 --lib $AndroidJar --min-api 26 --output "$tmp\dex" "$tmp\classes.jar"
  Assert-NativeBuild
  & jar.exe uf "$tmp\bundle.apk" -C "$tmp\dex" classes.dex -C "$tmp" assets
  Assert-NativeBuild
  & "$BuildTools\zipalign.exe" -f 4 "$tmp\bundle.apk" "$tmp\aligned.apk"
  Assert-NativeBuild
  if (!(Test-Path -LiteralPath $Keystore)) {
    if ($Keystore -ne "$Tools\shanhe-debug.jks") {throw 'Provide an existing keystore for release builds.'}
    & keytool.exe -genkeypair -keystore $Keystore -storepass android -keypass android -alias shanhe-debug -dname "CN=Shanhe Local Debug" -keyalg RSA -keysize 2048 -validity 10000
    Assert-NativeBuild
  }
  $options = if ($Keystore -eq "$Tools\shanhe-debug.jks") { @('--ks-pass','pass:android') } else { @('--ks-pass','env:SHANHE_STORE_PASS') }
  $apk = "$Output\ShanheNotes-Android.apk"
  & java.exe -jar "$BuildTools\lib\apksigner.jar" sign --ks $Keystore @options --v4-signing-enabled false --out $apk "$tmp\aligned.apk"
  Assert-NativeBuild
  & java.exe -jar "$BuildTools\lib\apksigner.jar" verify --verbose $apk
  Assert-NativeBuild
  & "$BuildTools\aapt2.exe" dump badging "$tmp\aligned.apk" | Select-Object -First 8
} finally {
  Pop-Location
}
