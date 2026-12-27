param(
    [string]$Origin,
    [ValidateRange(1,500)][int]$Rounds = 20
)
$routes = @('Public')
if ($Origin) {
    $address, $port = $Origin.Split(':')
    $ip = $null
    if ($Origin -notmatch '^([0-9]{1,3}\.){3}[0-9]{1,3}:\d{1,5}$' -or
        ![IPAddress]::TryParse($address, [ref]$ip) -or [int]$port -notin (1..65535)) {
        throw 'Expected IPv4:port'
    }
    $routes += 'Direct'
}
$results = foreach ($round in 1..$Rounds) {
    foreach ($route in $routes) {
        $options = @('--silent','--show-error','--header','Origin: https://shanhe.local','--max-time','8',
                     '--output','NUL','--write-out','%{http_code} %{time_total}')
        $endpoint = $env:VITE_NOTES_SITE
        if (!$endpoint) { throw 'Set VITE_NOTES_SITE' }
        if ($route -eq 'Direct') {
            $endpoint = "https://$Origin"
        }
        $line = & curl.exe @options "$endpoint/api/v1/device/me"
        $status, $seconds = $line -split ' '
        [pscustomobject]@{
            Route = $route
            Status = $status
            Success = ($LASTEXITCODE -eq 0 -and $status -eq '401')
            Ms = [math]::Round(1000 * [double]$seconds)
        }
    }
}
foreach ($route in $routes) {
    $samples = @($results | Where-Object Route -eq $route)
    $times = @($samples | Where-Object Success | Sort-Object Ms | Select-Object -ExpandProperty Ms)
    [pscustomobject]@{
        Route = $route
        Responses = ($samples.Status -join ',')
        Failed = $Rounds - $times.Count
        P50ms = $(if ($times.Count) { $times[[math]::Ceiling($times.Count * 0.5)-1] })
        P95ms = $(if ($times.Count) { $times[[math]::Ceiling($times.Count * 0.95)-1] })
    }
}
