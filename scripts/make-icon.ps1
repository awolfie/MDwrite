# Generates build/icon.png (1024x1024) and build/icon.ico (16-256) for MDwrite.
# Requires Windows PowerShell 5.1 (System.Drawing):  powershell.exe -NoProfile -File scripts/make-icon.ps1
# The design mirrors build/icon.svg (same 1024-unit coordinate system).
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$buildDir = Join-Path $root 'build'
New-Item -ItemType Directory -Force $buildDir | Out-Null

function P([double]$x, [double]$y) { New-Object System.Drawing.PointF([single]$x, [single]$y) }

function New-RoundedRect([double]$x, [double]$y, [double]$w, [double]$h, [double]$r) {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $path.AddArc($x, $y, $d, $d, 180, 90)
    $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

function Render-Icon([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.Clear([System.Drawing.Color]::Transparent)
    $s = $size / 1024.0
    $g.ScaleTransform([single]$s, [single]$s)

    $blue = [System.Drawing.ColorTranslator]::FromHtml('#2B579A')
    $blueDark = [System.Drawing.ColorTranslator]::FromHtml('#1E3F73')
    $fold = [System.Drawing.ColorTranslator]::FromHtml('#C9D7EC')
    $line = [System.Drawing.ColorTranslator]::FromHtml('#D5DFEF')

    # Rounded-square background with a subtle vertical gradient
    $bg = New-RoundedRect 48 48 928 928 210
    $rect = New-Object System.Drawing.RectangleF(0, 48, 1024, 928)
    $grad = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $blue, $blueDark, 90.0)
    $g.FillPath($grad, $bg)


    # White page with folded top-right corner
    $white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $g.FillPolygon($white, [System.Drawing.PointF[]]@((P 252 170), (P 622 170), (P 772 320), (P 772 854), (P 252 854)))
    $foldBrush = New-Object System.Drawing.SolidBrush($fold)
    $g.FillPolygon($foldBrush, [System.Drawing.PointF[]]@((P 622 170), (P 622 320), (P 772 320)))

    # Placeholder text lines
    $lineBrush = New-Object System.Drawing.SolidBrush($line)
    $g.FillPath($lineBrush, (New-RoundedRect 312 262 250 26 13))
    $g.FillPath($lineBrush, (New-RoundedRect 312 332 340 26 13))

    # "M" mark
    $ink = New-Object System.Drawing.SolidBrush($blue)
    $g.FillPolygon($ink, [System.Drawing.PointF[]]@(
        (P 312 680), (P 312 450), (P 358 450), (P 437 555), (P 516 450), (P 562 450),
        (P 562 680), (P 510 680), (P 510 525), (P 437 625), (P 364 525), (P 364 680)))

    # Down arrow
    $g.FillRectangle($ink, 627, 450, 46, 140)
    $g.FillPolygon($ink, [System.Drawing.PointF[]]@((P 585 585), (P 715 585), (P 650 680)))

    $g.Dispose()
    return $bmp
}

function Get-PngBytes($bmp) {
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    return $ms.ToArray()
}

# PNG 1024
$big = Render-Icon 1024
$pngPath = Join-Path $buildDir 'icon.png'
$big.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)
$big.Dispose()

# ICO with embedded PNG frames
$sizes = 16, 24, 32, 48, 64, 128, 256
$frames = @()
foreach ($sz in $sizes) {
    $b = Render-Icon $sz
    $frames += ,([byte[]](Get-PngBytes $b))
    $b.Dispose()
}
$out = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter($out)
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $sz = $sizes[$i]
    $dim = if ($sz -ge 256) { 0 } else { $sz }
    $w.Write([byte]$dim); $w.Write([byte]$dim); $w.Write([byte]0); $w.Write([byte]0)
    $w.Write([uint16]1); $w.Write([uint16]32)
    $w.Write([uint32]([byte[]]$frames[$i]).Length); $w.Write([uint32]$offset)
    $offset += ([byte[]]$frames[$i]).Length
}
foreach ($f in $frames) { $w.Write([byte[]]$f) }
$w.Flush()
[System.IO.File]::WriteAllBytes((Join-Path $buildDir 'icon.ico'), $out.ToArray())

Write-Host "Wrote $pngPath and icon.ico"
