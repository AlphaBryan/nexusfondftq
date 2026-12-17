import { execa } from 'execa';
import { z } from 'zod';

export interface WindowsAnimationStatus {
  supported: boolean;
  enabled: boolean | null;
}

export class WindowsAnimationError extends Error {
  constructor(message: string, readonly status = 500) { super(message); }
}

type RunWindowsCommand = (script: string) => Promise<string>;

async function runWindowsCommand(script: string): Promise<string> {
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => !/(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|PASS)$/i.test(name)));
  try {
    const result = await execa('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
    ], { env, extendEnv: false, windowsHide: true, timeout: 15_000, stdin: 'ignore' });
    return result.stdout;
  } catch {
    throw new WindowsAnimationError('Impossible de lire ou modifier les effets Windows. Vérifie les paramètres Windows ; la modification a peut-être déjà été appliquée.');
  }
}

const nativeApi = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DragonBoardAnimationSettings {
  [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW", SetLastError = true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  public static extern bool Read(uint action, uint param, ref int value, uint flags);
  [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW", SetLastError = true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  public static extern bool Write(uint action, uint param, IntPtr value, uint flags);
}
'@
function Read-AnimationSetting {
  [int]$value = 0
  if (-not [DragonBoardAnimationSettings]::Read(0x1042, 0, [ref]$value, 0)) {
    throw 'Unable to read Windows animation settings.'
  }
  return ($value -ne 0)
}
`;

export class WindowsAnimationSettings {
  private changing = false;

  constructor(
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly run: RunWindowsCommand = runWindowsCommand,
  ) {}

  private async read(script: string): Promise<boolean> {
    const output = await this.run(script);
    try {
      return z.object({ enabled: z.boolean() }).strict().parse(JSON.parse(output) as unknown).enabled;
    } catch {
      throw new WindowsAnimationError('Windows a renvoyé un état des animations invalide. Vérifie les paramètres Windows.');
    }
  }

  async get(): Promise<WindowsAnimationStatus> {
    if (this.platform !== 'win32') return { supported: false, enabled: null };
    return { supported: true, enabled: await this.read(`${nativeApi}
@{ enabled = (Read-AnimationSetting) } | ConvertTo-Json -Compress
`) };
  }

  async set(enabled: boolean): Promise<WindowsAnimationStatus> {
    if (this.platform !== 'win32') throw new WindowsAnimationError('Ce réglage nécessite un serveur Dragon Board local sous Windows.', 501);
    if (this.changing) throw new WindowsAnimationError('Une modification des effets Windows est déjà en cours.', 409);
    this.changing = true;
    try {
      const actual = await this.read(`${nativeApi}
$desired = ${enabled ? '$true' : '$false'}
if ((Read-AnimationSetting) -ne $desired) {
  $value = [IntPtr]::new([int]$desired)
  if (-not [DragonBoardAnimationSettings]::Write(0x1043, 0, $value, 3)) {
    throw 'Unable to update Windows animation settings.'
  }
}
@{ enabled = (Read-AnimationSetting) } | ConvertTo-Json -Compress
`);
      if (actual !== enabled) {
        throw new WindowsAnimationError('Windows n’a pas confirmé le réglage demandé. Vérifie les paramètres Windows.', 409);
      }
      return { supported: true, enabled: actual };
    } finally {
      this.changing = false;
    }
  }
}
