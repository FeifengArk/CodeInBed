param(
    [Parameter(Mandatory=$true)][ValidateRange(1024,65535)][int]$Port,
    [Parameter(Mandatory=$true)][ipaddress]$Address
)
$ErrorActionPreference='Stop'
# Change only the port of an existing matching rule. Never create or widen a rule.
$ip = $Address.IPAddressToString
$subnet = $ip.Substring(0, $ip.LastIndexOf('.') + 1) + '0'
$nic = @(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $ip -PrefixLength 24)
if ($nic.Count -ne 1) { throw 'Expected a single matching local /24 interface.' }
$rule = Get-NetFirewallRule -Name 'BedsideCodex47831' -ErrorAction Stop
$program = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
if (($rule | Get-NetFirewallApplicationFilter).Program -ne $program) { throw 'Unexpected firewall application.' }
$scope = $rule | Get-NetFirewallAddressFilter
$ports = $rule | Get-NetFirewallPortFilter
$adapter = $rule | Get-NetFirewallInterfaceFilter
if ($rule.Direction -ne 'Inbound' -or $rule.Action -ne 'Allow' -or
    $ports.Protocol -ne 'TCP' -or ($adapter.InterfaceAlias -join ',') -ne $nic[0].InterfaceAlias -or
    ($scope.LocalAddress -join ',') -ne $ip -or
    ($scope.RemoteAddress -join ',') -notin @("$subnet/24","$subnet/255.255.255.0")) {
    throw 'Existing firewall scope does not match this interface.'
}
if (($ports.LocalPort -join ',') -eq "$Port") { exit 0 }
Set-NetFirewallRule -Name 'BedsideCodex47831' -NewDisplayName "CodeInBed LAN $Port" -LocalPort $Port
