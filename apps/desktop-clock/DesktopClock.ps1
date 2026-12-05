# Desktop Clock Widget - transparent, draggable clock for the Windows desktop.
# Left-drag to move. Right-click for options. Position and settings are saved.

# Log file next to the script (kept small)
$logPath = Join-Path $PSScriptRoot 'clock.log'
function Write-ClockLog([string]$msg) {
    try {
        if ((Test-Path $logPath) -and (Get-Item $logPath).Length -gt 200KB) { Remove-Item $logPath -Force }
        Add-Content -Path $logPath -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $msg)
    } catch {}
}
# Any uncaught error: log it and exit with code 1 so the launcher restarts the clock
trap { Write-ClockLog "FATAL: $($_.Exception.Message) at line $($_.InvocationInfo.ScriptLineNumber)"; exit 1 }

Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

# Keeps the widget at the bottom of the window stack (behind all other windows)
Add-Type -ReferencedAssemblies WindowsBase, PresentationCore, PresentationFramework, System.Xaml -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Interop;
public static class DeskPin {
    [DllImport("user32.dll")]
    static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [StructLayout(LayoutKind.Sequential)]
    struct WINDOWPOS { public IntPtr hwnd; public IntPtr hwndInsertAfter; public int x, y, cx, cy; public uint flags; }
    static readonly IntPtr HWND_BOTTOM = new IntPtr(1);
    const int WM_WINDOWPOSCHANGING = 0x0046;
    const uint SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOZORDER = 0x4, SWP_NOACTIVATE = 0x10;
    public static bool Enabled = true;
    static IntPtr handle;
    public static void Attach(System.Windows.Window w) {
        handle = new WindowInteropHelper(w).Handle;
        HwndSource.FromHwnd(handle).AddHook(Hook);
        PushBottom();
    }
    public static void PushBottom() {
        if (Enabled && handle != IntPtr.Zero)
            SetWindowPos(handle, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE);
    }
    static IntPtr Hook(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled) {
        if (Enabled && msg == WM_WINDOWPOSCHANGING) {
            var p = (WINDOWPOS)Marshal.PtrToStructure(lParam, typeof(WINDOWPOS));
            p.hwndInsertAfter = HWND_BOTTOM;
            p.flags &= ~SWP_NOZORDER;
            Marshal.StructureToPtr(p, lParam, false);
        }
        return IntPtr.Zero;
    }
}
'@

# Single instance guard
$mutex = New-Object System.Threading.Mutex($false, 'Local\DesktopClockWidget')
if (-not $mutex.WaitOne(0)) { exit }

$settingsPath = Join-Path $PSScriptRoot 'settings.json'
$settings = [ordered]@{ Left = 100; Top = 100; Topmost = $false; Seconds = $true; Hour24 = $false }
if (Test-Path $settingsPath) {
    try {
        $saved = Get-Content $settingsPath -Raw | ConvertFrom-Json
        foreach ($p in $saved.PSObject.Properties) { $settings[$p.Name] = $p.Value }
    } catch {}
}

[xml]$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        ShowInTaskbar="False" ResizeMode="NoResize" SizeToContent="WidthAndHeight">
  <!-- Whole widget is scaled by ScaleXf (mouse wheel or corner-grip drag) -->
  <Grid x:Name="Root">
  <Grid.LayoutTransform>
    <ScaleTransform x:Name="ScaleXf" ScaleX="1" ScaleY="1"/>
  </Grid.LayoutTransform>
  <Border x:Name="Card" CornerRadius="18">
  <Border x:Name="Overlay" CornerRadius="18" Padding="28,16,28,18">
    <Border.Background>
      <SolidColorBrush Color="#000000" Opacity="0.35"/>
    </Border.Background>
    <StackPanel>
      <!-- Hidden "ghost" texts reserve the widest possible size so the widget never resizes -->
      <Grid HorizontalAlignment="Center">
      <TextBlock x:Name="GhostTime" FontSize="72" Visibility="Hidden"
                 Typography.NumeralAlignment="Tabular">
        <Run x:Name="GhostTimeRun"/><Run x:Name="GhostAmPmRun" FontSize="30"/>
      </TextBlock>
      <TextBlock x:Name="TimeText" FontSize="72"
                 Foreground="White" HorizontalAlignment="Center"
                 Typography.NumeralAlignment="Tabular">
        <TextBlock.Effect>
          <DropShadowEffect BlurRadius="12" ShadowDepth="0" Opacity="0.6"/>
        </TextBlock.Effect>
        <Run x:Name="TimeRun"/><Run x:Name="AmPmRun" FontSize="30"/>
      </TextBlock>
      </Grid>
      <Grid HorizontalAlignment="Center" Margin="0,-6,0,0">
      <TextBlock x:Name="GhostDate" FontSize="20" Visibility="Hidden"
                 Text="Wednesday, September 30, 0000" Typography.NumeralAlignment="Tabular"/>
      <TextBlock x:Name="DateText" FontSize="20"
                 Foreground="#DDFFFFFF" HorizontalAlignment="Center"
                 Typography.NumeralAlignment="Tabular"/>
      </Grid>
    </StackPanel>
  </Border>
  </Border>
  <!-- Dashed outline shown only while resizing -->
  <Rectangle x:Name="ResizeFrame" RadiusX="18" RadiusY="18" Stroke="White" StrokeThickness="2"
             StrokeDashArray="4 3" Opacity="0.8" IsHitTestVisible="False" Visibility="Collapsed"/>
  <!-- Invisible hot zone in the top-right corner; the small button only appears while hovering it -->
  <Border x:Name="CornerZone" Width="40" Height="40" Background="#01000000"
          HorizontalAlignment="Right" VerticalAlignment="Top">
    <Border x:Name="ResizeBtn" Width="20" Height="20" CornerRadius="10" Cursor="Hand"
            HorizontalAlignment="Right" VerticalAlignment="Top" Margin="0,5,5,0"
            Background="#99000000" Visibility="Hidden" ToolTip="Move / resize">
      <TextBlock x:Name="ResizeBtnIcon" Text="&#x2922;" FontSize="12" Foreground="White"
                 HorizontalAlignment="Center" VerticalAlignment="Center" Margin="0,-1,0,0"/>
    </Border>
  </Border>
  <!-- Corner grip: only exists in resize mode -->
  <TextBlock x:Name="Grip" Text="&#x25E2;" FontSize="18" Foreground="White" Opacity="0.9"
             HorizontalAlignment="Right" VerticalAlignment="Bottom" Margin="0,0,6,4"
             Cursor="SizeNWSE" Visibility="Collapsed" ToolTip="Drag to resize"/>
  </Grid>
</Window>
'@

$window   = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $xaml))
$timeText = $window.FindName('TimeText')
$dateText = $window.FindName('DateText')
$timeRun  = $window.FindName('TimeRun')
$ampmRun  = $window.FindName('AmPmRun')
$ghostTimeRun = $window.FindName('GhostTimeRun')
$ghostAmPmRun = $window.FindName('GhostAmPmRun')
$card     = $window.FindName('Card')
$scaleXf  = $window.FindName('ScaleXf')
$grip     = $window.FindName('Grip')
$timeBlocks = @($window.FindName('TimeText'), $window.FindName('GhostTime'))
$dateBlocks = @($dateText, $window.FindName('GhostDate'))

# Font choices (all built into Windows 10/11)
$fonts = [ordered]@{
    'Bahnschrift'               = @{ Family = 'Bahnschrift';               Stretch = 'Normal' }
    'Bahnschrift Condensed'     = @{ Family = 'Bahnschrift';               Stretch = 'Condensed' }
    'Segoe UI Variable Display' = @{ Family = 'Segoe UI Variable Display'; Stretch = 'Normal' }
    'Cascadia Mono'             = @{ Family = 'Cascadia Mono';             Stretch = 'Normal' }
    'Segoe UI (classic)'        = @{ Family = 'Segoe UI';                  Stretch = 'Normal' }
}
if (-not $settings.Contains('Font') -or -not $fonts.Contains([string]$settings.Font)) { $settings.Font = 'Bahnschrift' }
function Set-ClockFont([string]$name) {
    $f = $fonts[$name]
    $family  = New-Object System.Windows.Media.FontFamily($f.Family)
    $stretch = [System.Windows.FontStretches]::($f.Stretch)
    foreach ($tb in $timeBlocks) {
        $tb.FontFamily = $family; $tb.FontStretch = $stretch
        $tb.FontWeight = [System.Windows.FontWeights]::Light
    }
    foreach ($tb in $dateBlocks) {
        $tb.FontFamily = $family; $tb.FontStretch = $stretch
        $tb.FontWeight = [System.Windows.FontWeights]::Normal
    }
}
Set-ClockFont $settings.Font

# Size (scale factor), clamped to a sensible range
if (-not $settings.Contains('Scale')) { $settings.Scale = 1.0 }
function Set-ClockScale([double]$s) {
    $s = [Math]::Max(0.5, [Math]::Min(4.0, $s))
    $settings.Scale = $s
    $scaleXf.ScaleX = $s; $scaleXf.ScaleY = $s
}
Set-ClockScale ([double]$settings.Scale)

# Background image: a prepared PNG copy is kept in the app folder, cropped to fill the widget
. (Join-Path $PSScriptRoot 'BackgroundImage.ps1')

function Show-BackgroundBitmap($bitmap) {
    if ($bitmap) {
        $brush = New-Object System.Windows.Media.ImageBrush($bitmap)
        $brush.Stretch = [System.Windows.Media.Stretch]::UniformToFill
        $brush.Freeze()
        $card.Background = $brush
    } else {
        $card.Background = $null
    }
}

# Saved background copies only: background.<ext> (old versions) or background_<ticks>.png.
# Never matches BackgroundImage.ps1.
function Get-BackgroundFiles {
    Get-ChildItem -LiteralPath $PSScriptRoot -File |
        Where-Object { $_.Name -match '^background(_\d+)?\.[a-z]+$' -and $_.Extension -ne '.ps1' }
}

# Loads a user-chosen image; old background is only replaced once the new one works
function Import-BackgroundImage([string]$sourcePath) {
    try {
        $bitmap = Read-BackgroundBitmap $sourcePath
        $target = Join-Path $PSScriptRoot ('background_' + [DateTime]::Now.Ticks + '.png')
        Save-BackgroundBitmap $bitmap $target
    } catch {
        [void][System.Windows.MessageBox]::Show(
            "Couldn't use this image:`n$sourcePath`n`n$($_.Exception.Message)",
            'Desktop Clock', 'OK', 'Warning')
        return
    }
    Get-BackgroundFiles | Where-Object { $_.FullName -ne $target } |
        Remove-Item -Force -ErrorAction SilentlyContinue
    $settings.Background = $target
    Show-BackgroundBitmap $bitmap
    Save-Settings
}

if ($settings.Contains('Background') -and $settings.Background) {
    try { Show-BackgroundBitmap (Read-BackgroundBitmap $settings.Background) } catch { Show-BackgroundBitmap $null }
}

# Drag an image file onto the clock to use it as the background
$window.AllowDrop = $true
$window.Add_DragOver({
    param($s, $e)
    $e.Effects = if ($e.Data.GetDataPresent([System.Windows.DataFormats]::FileDrop)) { 'Copy' } else { 'None' }
    $e.Handled = $true
})
$window.Add_Drop({
    param($s, $e)
    $files = $e.Data.GetData([System.Windows.DataFormats]::FileDrop)
    if ($files -and $files.Count -gt 0) { Import-BackgroundImage $files[0] }
})

$window.Left    = [double]$settings.Left
$window.Top     = [double]$settings.Top
$window.Topmost = [bool]$settings.Topmost
[DeskPin]::Enabled = -not [bool]$settings.Topmost
$window.Add_SourceInitialized({ [DeskPin]::Attach($window) })

function Save-Settings {
    $settings.Left = $window.Left
    $settings.Top  = $window.Top
    $settings | ConvertTo-Json | Set-Content -Path $settingsPath -Encoding UTF8
}

function Update-Clock {
    $now = Get-Date
    $fmt = if ($settings.Hour24) { 'HH:mm' } else { 'h:mm' }
    if ($settings.Seconds) { $fmt += ':ss' }
    $timeRun.Text = $now.ToString($fmt)
    $ampmRun.Text = if ($settings.Hour24) { '' } else { ' ' + $now.ToString('tt') }
    # Widest layout for the current format: two-digit hour, "MM" covers both AM and PM
    $ghostTimeRun.Text = if ($settings.Seconds) { '00:00:00' } else { '00:00' }
    $ghostAmPmRun.Text = if ($settings.Hour24) { '' } else { ' MM' }
    $dateText.Text = $now.ToString('dddd, MMMM d, yyyy')
}

# Drag to move - only while the resize button is active; otherwise the clock is locked in place
$window.Add_MouseLeftButtonDown({
    if ($script:resizing) { $window.DragMove(); Save-Settings }
})

# Resize mode: click the resize button to start, click it again (check mark) to finish.
# Outside resize mode the mouse wheel and the grip do nothing.
$resizeBtn     = $window.FindName('ResizeBtn')
$resizeBtnIcon = $window.FindName('ResizeBtnIcon')
$resizeFrame   = $window.FindName('ResizeFrame')
$script:resizing = $false
function Set-ResizeMode([bool]$on) {
    $script:resizing = $on
    $grip.Visibility        = if ($on) { 'Visible' } else { 'Collapsed' }
    $resizeFrame.Visibility = if ($on) { 'Visible' } else { 'Collapsed' }
    $resizeBtnIcon.Text     = if ($on) { [string][char]0x2713 } else { [string][char]0x2922 }
    $resizeBtn.ToolTip      = if ($on) { 'Done' } else { 'Move / resize' }
    $window.Cursor          = if ($on) { [System.Windows.Input.Cursors]::SizeAll } else { $null }
    if (-not $on) {
        if (-not $cornerZone.IsMouseOver) { $resizeBtn.Visibility = 'Hidden' }
        Save-Settings
    }
}
# Button only appears (and can only be clicked) while hovering the top-right corner
$cornerZone = $window.FindName('CornerZone')
$cornerZone.Add_MouseEnter({ $resizeBtn.Visibility = 'Visible' })
$cornerZone.Add_MouseLeave({ if (-not $script:resizing) { $resizeBtn.Visibility = 'Hidden' } })
$resizeBtn.Add_MouseLeftButtonDown({ param($s, $e); $e.Handled = $true })   # don't start a move
$resizeBtn.Add_MouseLeftButtonUp({
    param($s, $e)
    Set-ResizeMode (-not $script:resizing)
    $e.Handled = $true
})
# Clicking somewhere else on the desktop ends resize mode
$window.Add_Deactivated({ if ($script:resizing) { Set-ResizeMode $false } })

$window.Add_MouseWheel({
    param($s, $e)
    if (-not $script:resizing) { return }
    $factor = if ($e.Delta -gt 0) { 1.08 } else { 1 / 1.08 }
    Set-ClockScale ($settings.Scale * $factor)
})

$script:gripStart = $null
$grip.Add_MouseLeftButtonDown({
    param($s, $e)
    $script:gripStart = @{ X = $window.PointToScreen($e.GetPosition($window)).X
                           Width = $window.ActualWidth; Scale = $settings.Scale }
    [void]$grip.CaptureMouse()
    $e.Handled = $true   # don't start a window move
})
$grip.Add_MouseMove({
    param($s, $e)
    if ($script:gripStart -and $grip.IsMouseCaptured) {
        $x = $window.PointToScreen($e.GetPosition($window)).X
        $newWidth = [Math]::Max(40, $script:gripStart.Width + ($x - $script:gripStart.X))
        Set-ClockScale ($script:gripStart.Scale * $newWidth / $script:gripStart.Width)
    }
})
$grip.Add_MouseLeftButtonUp({
    param($s, $e)
    $grip.ReleaseMouseCapture()
    $script:gripStart = $null
    $e.Handled = $true
    Save-Settings
})

# Right-click menu
$menu = New-Object System.Windows.Controls.ContextMenu
function Add-MenuEntry([string]$header, [bool]$checkable, [bool]$checked, [scriptblock]$onClick) {
    $item = New-Object System.Windows.Controls.MenuItem
    $item.Header = $header
    $item.IsCheckable = $checkable
    $item.IsChecked = $checked
    $item.Add_Click($onClick)
    [void]$menu.Items.Add($item)
}
Add-MenuEntry 'Always on top' $true ([bool]$settings.Topmost) {
    $settings.Topmost = $this.IsChecked
    [DeskPin]::Enabled = -not $this.IsChecked
    $window.Topmost = $this.IsChecked
    [DeskPin]::PushBottom()
    Save-Settings }
Add-MenuEntry 'Show seconds' $true ([bool]$settings.Seconds) {
    $settings.Seconds = $this.IsChecked; Update-Clock; Save-Settings }
Add-MenuEntry '24-hour time' $true ([bool]$settings.Hour24) {
    $settings.Hour24 = $this.IsChecked; Update-Clock; Save-Settings }
$fontMenu = New-Object System.Windows.Controls.MenuItem
$fontMenu.Header = 'Font'
foreach ($name in $fonts.Keys) {
    $fi = New-Object System.Windows.Controls.MenuItem
    $fi.Header = $name
    $fi.IsCheckable = $true
    $fi.IsChecked = ($name -eq $settings.Font)
    $fi.Add_Click({
        foreach ($other in $fontMenu.Items) { $other.IsChecked = ($other -eq $this) }
        $settings.Font = [string]$this.Header
        Set-ClockFont $settings.Font
        Save-Settings
    })
    [void]$fontMenu.Items.Add($fi)
}
[void]$menu.Items.Add($fontMenu)
Add-MenuEntry 'Reset size' $false $false { Set-ClockScale 1.0; Save-Settings }
[void]$menu.Items.Add((New-Object System.Windows.Controls.Separator))
Add-MenuEntry 'Change background image...' $false $false {
    $dlg = New-Object Microsoft.Win32.OpenFileDialog
    $dlg.Title = 'Choose a background image'
    $dlg.Filter = "Images|$script:ImageExtensions|All files|*.*"
    if ($dlg.ShowDialog($window)) { Import-BackgroundImage $dlg.FileName }
}
Add-MenuEntry 'Remove background image' $false $false {
    $settings.Background = ''
    Show-BackgroundBitmap $null
    Get-BackgroundFiles | Remove-Item -Force -ErrorAction SilentlyContinue
    Save-Settings
}
[void]$menu.Items.Add((New-Object System.Windows.Controls.Separator))
Add-MenuEntry 'Exit' $false $false { Save-Settings; $window.Close() }
$window.ContextMenu = $menu

# Tick timer
$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(500)
$timer.Add_Tick({ Update-Clock })
$timer.Start()
Update-Clock

# Reset position if saved spot is off-screen (e.g. monitor removed)
$window.Add_Loaded({
    $vl = [System.Windows.SystemParameters]::VirtualScreenLeft
    $vt = [System.Windows.SystemParameters]::VirtualScreenTop
    $vw = [System.Windows.SystemParameters]::VirtualScreenWidth
    $vh = [System.Windows.SystemParameters]::VirtualScreenHeight
    if ($window.Left -lt $vl -or $window.Left -gt ($vl + $vw - 50) -or
        $window.Top -lt $vt -or $window.Top -gt ($vt + $vh - 50)) {
        $window.Left = 100; $window.Top = 100
    }
})

Write-ClockLog 'clock started'
[void]$window.ShowDialog()
Write-ClockLog 'clock closed'
$mutex.ReleaseMutex()
exit 0
