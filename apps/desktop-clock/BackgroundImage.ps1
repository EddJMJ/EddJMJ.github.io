# Image loading for the Desktop Clock background.
# Dot-sourced by DesktopClock.ps1 (and by the test script).
#  - reads the file into memory (no file lock, any path characters are fine)
#  - ignores broken color profiles (a common WPF crash cause)
#  - applies EXIF orientation so phone photos are not sideways
#  - shrinks very large images to save memory

Add-Type -AssemblyName PresentationCore, WindowsBase

$script:ImageExtensions = '*.jpg;*.jpeg;*.jfif;*.png;*.bmp;*.gif;*.tif;*.tiff;*.webp;*.heic;*.heif;*.avif;*.ico'

function Read-BackgroundBitmap([string]$path, [int]$maxSide = 1920) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "File not found: $path" }
    $bytes = [IO.File]::ReadAllBytes($path)
    if ($bytes.Length -eq 0) { throw 'The file is empty.' }
    $stream = New-Object IO.MemoryStream(, $bytes)
    try {
        $decoder = [System.Windows.Media.Imaging.BitmapDecoder]::Create($stream,
            [System.Windows.Media.Imaging.BitmapCreateOptions]::IgnoreColorProfile,
            [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
    } catch {
        throw "Windows can't read this image format. Try saving it as JPG or PNG first. ($($_.Exception.InnerException.Message))"
    }
    $frame = $decoder.Frames[0]
    if ($frame.PixelWidth -lt 1 -or $frame.PixelHeight -lt 1) { throw 'The image has no pixels.' }

    # EXIF orientation (1 = normal)
    $orientation = 1
    try {
        $meta = $frame.Metadata -as [System.Windows.Media.Imaging.BitmapMetadata]
        if ($meta -and $meta.ContainsQuery('System.Photo.Orientation')) {
            $orientation = [int]$meta.GetQuery('System.Photo.Orientation')
        }
    } catch {}

    $scale = [Math]::Min(1.0, $maxSide / [double][Math]::Max($frame.PixelWidth, $frame.PixelHeight))
    $angle = 0; $flip = $false
    switch ($orientation) {
        2 { $flip = $true }
        3 { $angle = 180 }
        4 { $angle = 180; $flip = $true }
        5 { $angle = 90;  $flip = $true }
        6 { $angle = 90 }
        7 { $angle = 270; $flip = $true }
        8 { $angle = 270 }
    }
    $group = New-Object System.Windows.Media.TransformGroup
    $sx = if ($flip) { -$scale } else { $scale }
    $group.Children.Add((New-Object System.Windows.Media.ScaleTransform($sx, $scale)))
    if ($angle) { $group.Children.Add((New-Object System.Windows.Media.RotateTransform($angle))) }

    $result = [System.Windows.Media.Imaging.BitmapSource]$frame
    if ($scale -lt 1.0 -or $angle -or $flip) {
        $result = New-Object System.Windows.Media.Imaging.TransformedBitmap($frame, $group)
    }
    # Materialize pixels so nothing depends on the stream any more
    $cached = New-Object System.Windows.Media.Imaging.CachedBitmap($result,
        [System.Windows.Media.Imaging.BitmapCreateOptions]::None,
        [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
    $cached.Freeze()
    return $cached
}

# Saves the prepared bitmap as PNG (orientation and size already applied)
function Save-BackgroundBitmap([System.Windows.Media.Imaging.BitmapSource]$bitmap, [string]$path) {
    $encoder = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
    $encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
    $fs = [IO.File]::Create($path)
    try { $encoder.Save($fs) } finally { $fs.Dispose() }
}
