import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

/** Windows DPAPI encrypts keys for the current Windows user. No key is passed in argv. */
export function createWindowsLiveCredentialProtection() {
  if (process.platform !== 'win32') return undefined
  const powershell = join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )

  function protect(operation, bytes) {
    const command = `
      $ErrorActionPreference = 'Stop'
      Add-Type -AssemblyName System.Security
      $bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
      $result = [Security.Cryptography.ProtectedData]::${operation}(
        $bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser
      )
      [Console]::Write([Convert]::ToBase64String($result))
    `
    try {
      return execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], {
        input: bytes,
        encoding: 'utf8',
        timeout: 5000,
        maxBuffer: 32_768,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      }).trim()
    } catch {
      throw new Error('Windows key protection unavailable')
    }
  }

  return {
    seal: (key) => protect('Protect', Buffer.from(key, 'utf8').toString('base64')),
    unseal: (ciphertext) =>
      Buffer.from(protect('Unprotect', ciphertext), 'base64').toString('utf8'),
  }
}
