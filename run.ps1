$ErrorActionPreference = "Stop"

$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 8765)
$listener.Start()
Write-Host "LiveLens is running at http://127.0.0.1:8765/ (press Ctrl+C to stop)"

try {
  while ($true) {
    $client = $listener.AcceptTcpClient()
    $stream = $client.GetStream()
    $reader = [System.IO.StreamReader]::new($stream)

    try {
      $requestLine = $reader.ReadLine()
      $path = ""
      if ($requestLine -match "^GET\s+([^\s]+)") {
        $path = [Uri]::UnescapeDataString($Matches[1].Split("?")[0])
      }

      while ($true) {
        $headerLine = $reader.ReadLine()
        if ([string]::IsNullOrEmpty($headerLine)) { break }
      }

      $fileName = switch ($path) {
        "/" { "index.html" }
        "/index.html" { "index.html" }
        "/styles.css" { "styles.css" }
        "/app.js" { "app.js" }
        default { "" }
      }

      if ($fileName) {
        $filePath = Join-Path $PSScriptRoot $fileName
        $body = [System.IO.File]::ReadAllBytes($filePath)
        $contentType = switch ([System.IO.Path]::GetExtension($fileName)) {
          ".html" { "text/html; charset=utf-8" }
          ".css" { "text/css; charset=utf-8" }
          ".js" { "text/javascript; charset=utf-8" }
        }
        $status = "200 OK"
      } else {
        $body = [System.Text.Encoding]::UTF8.GetBytes("Not Found")
        $contentType = "text/plain; charset=utf-8"
        $status = "404 Not Found"
      }

      $headers = [System.Text.Encoding]::ASCII.GetBytes(
        "HTTP/1.1 $status`r`nContent-Type: $contentType`r`nContent-Length: $($body.Length)`r`nConnection: close`r`n`r`n"
      )
      $stream.Write($headers, 0, $headers.Length)
      $stream.Write($body, 0, $body.Length)
      $stream.Flush()
    } finally {
      $reader.Dispose()
      $stream.Dispose()
      $client.Close()
    }
  }
} finally {
  $listener.Stop()
}
