# Only invoke Codex's own Steer action beside one verified, queued text.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
function Finish-Guide([string]$result) {
    [Console]::WriteLine($result)
    exit 0
}
function Normalize-Label([string]$value) { return ($value -replace '\s+', ' ').Trim() }
try {
    $request = [Console]::ReadLine() | ConvertFrom-Json
    if ($request.id -notmatch '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$') { Finish-Guide 'unavailable' }
    $text = Normalize-Label $request.text
    $title = Normalize-Label $request.title
    if (!$text -or !$title) { Finish-Guide 'unavailable' }
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    $pkg = Get-AppxPackage -Name OpenAI.Codex | Where-Object { $_.PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0' } | Select-Object -First 1
    if (!$pkg) { Finish-Guide 'unavailable' }
    $app = Join-Path $pkg.InstallLocation 'app'
    $names = @((Join-Path $app 'ChatGPT.exe'), (Join-Path $app 'Codex.exe'))
    $windows = @(Get-Process -Name ChatGPT,Codex -ErrorAction SilentlyContinue | Where-Object {
        $_.MainWindowHandle -ne 0 -and $_.SessionId -eq [Diagnostics.Process]::GetCurrentProcess().SessionId -and $_.Path -in $names
    })
    if ($windows.Count -ne 1) { Finish-Guide 'unavailable' }
    $win = [Windows.Automation.AutomationElement]::FromHandle($windows[0].MainWindowHandle)
    $walker = [Windows.Automation.TreeWalker]::ControlViewWalker
    $scope = [Windows.Automation.TreeScope]::Descendants
    $type = [Windows.Automation.AutomationElement]::ControlTypeProperty
    $name = [Windows.Automation.AutomationElement]::NameProperty
    $document = [Windows.Automation.PropertyCondition]::new($type,[Windows.Automation.ControlType]::Document)
    $button = [Windows.Automation.PropertyCondition]::new($type,[Windows.Automation.ControlType]::Button)
    $label = [Windows.Automation.PropertyCondition]::new($type,[Windows.Automation.ControlType]::Text)
    $steer = [Windows.Automation.AndCondition]::new($button,[Windows.Automation.OrCondition]::new(
        [Windows.Automation.PropertyCondition]::new($name,'引导'),[Windows.Automation.PropertyCondition]::new($name,'Steer')))
    function Find-Document {
        $docs = $win.FindAll($scope,$document)
        if ($docs.Count -ne 1) { return }
        $actual = Normalize-Label $docs[0].Current.Name
        if ($actual -ceq $title -or ($title.Length -eq 100 -and $actual.StartsWith($title,[StringComparison]::Ordinal))) { return $docs[0] }
    }
    function Find-SteerButton {
        $doc = Find-Document
        if (!$doc) { return }
        $actions = $doc.FindAll($scope,$steer)
        if ($actions.Count -ne 1) { return }
        $action = $actions[0]
        if (!$action.Current.IsEnabled -or $action.Current.IsOffscreen) { return }
        $previous = $walker.GetPreviousSibling($action)
        $next = $walker.GetNextSibling($action)
        if (!$previous -or !$next -or $next.Current.ControlType -ne [Windows.Automation.ControlType]::Button) { return }
        if ($next.Current.Name -notmatch '^(删除队列中第\s*1\s*条消息|(?:Delete|Remove) (?:queued message 1|message 1 from (?:the )?queue))$') { return }
        $parts = @($previous.FindAll($scope,$label) | ForEach-Object { $_.Current.Name })
        if ((Normalize-Label ($parts -join ' ')) -cne $text) { return }
        return $action
    }
    if (!(Find-Document) -or $win.Current.IsOffscreen) {
        # The caller has explicitly requested opening this exact desktop conversation.
        Start-Process -FilePath ('codex://threads/' + $request.id) -WindowStyle Hidden
    }
    $deadline = [DateTime]::UtcNow.AddSeconds(18)
    do {
        $target = Find-SteerButton
        if ($target) { break }
        Start-Sleep -Milliseconds 220
    } while ([DateTime]::UtcNow -lt $deadline)
    if (!$target) { Finish-Guide 'unmatched' }
    [Console]::WriteLine('ready')
    if ([Console]::ReadLine() -cne 'go') { Finish-Guide 'changed' }
    $rechecked = Find-SteerButton
    if (!$rechecked -or ![Windows.Automation.Automation]::Compare($target,$rechecked)) { Finish-Guide 'changed' }
    $pattern = $rechecked.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern)
    $pattern.Invoke()
    Finish-Guide 'invoked'
} catch { Finish-Guide 'unavailable' }
