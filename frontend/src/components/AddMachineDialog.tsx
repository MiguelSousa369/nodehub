import { AppWindow, Terminal } from 'lucide-react'
import { useEffect, useState } from 'react'

import { useI18n } from '../i18n'
import { downloadInstaller, getInstallerStatus } from '../services/api'
import type { InstallerOs, InstallerStatus } from '../types'
import { copyText } from '../utils/clipboard'
import Dialog from './Dialog'
import Segmented from './Segmented'

/** How to run the installer by hand. Windows: when it blocks scripts (it asks for administrator rights by itself). */
const RUN_COMMAND: Record<InstallerOs, string> = {
  windows: String.raw`powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\Downloads\nodehub-install.ps1"`,
  linux  : 'sudo bash nodehub-install.sh',
}

const OS_KEY = 'nodehub.installerOs'   // remembers the last system picked on this browser

interface AddMachineDialogProps {
  open   : boolean
  onClose: () => void
}

/** The three steps to add a client PC: download the installer (Windows or Linux), run it, configure the machine. */
export default function AddMachineDialog({ open, onClose }: AddMachineDialogProps) {
  const { t } = useI18n()
  const [os, setOs]         = useState<InstallerOs>(() => (localStorage.getItem(OS_KEY) === 'linux' ? 'linux' : 'windows'))
  const [status, setStatus] = useState<InstallerStatus | null>(null)
  const [error, setError]   = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!open) return
    setError(null)
    setCopied(false)
    setStatus(null)
    getInstallerStatus(os).then(setStatus).catch((e: Error) => setError(e.message))
  }, [open, os])

  function pickOs(next: InstallerOs) {
    localStorage.setItem(OS_KEY, next)
    setOs(next)
  }

  async function download() {
    try {
      await downloadInstaller(os)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  async function copyCommand() {
    try {
      await copyText(RUN_COMMAND[os])
      setCopied(true)
    } catch {
      setError(t.common.copyFailed)
    }
  }

  return (
    <Dialog open={open} title={t.addMachine.title} onClose={onClose}>
      <div className="mb-4">
        <Segmented<InstallerOs>
          label={t.addMachine.system}
          value={os}
          onChange={pickOs}
          options={[
            { value: 'windows', label: 'Windows', icon: <AppWindow size={13} /> },
            { value: 'linux', label: 'Linux', icon: <Terminal size={13} /> },
          ]}
        />
      </div>
      <ol className="list-decimal space-y-3 pl-5 text-sm">
        <li>
          <button className="btn-primary" disabled={!status?.ready} onClick={download}>{t.addMachine.download}</button>
          {status && !status.ready && (
            <div className="mt-2 text-danger dark:text-danger-dark">
              {t.addMachine.notConfigured}
              <ul className="list-disc pl-5">{status.missing.map((m) => <li key={m}>{t.addMachine.missing[m] ?? m}</li>)}</ul>
            </div>
          )}
          {error && <div className="mt-2 text-danger dark:text-danger-dark">{error}</div>}
        </li>
        <li>
          {os === 'linux' ? t.addMachine.step2Linux : t.addMachine.step2}
          <div className="mt-2 text-[13px] text-slate-500 dark:text-slate-400">{os === 'linux' ? t.addMachine.runLinux : t.addMachine.blocked}</div>
          <div className="mt-1 flex items-start gap-2">
            <code className="min-w-0 flex-1 break-all rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-[12px] dark:border-slate-700 dark:bg-slate-800/60">{RUN_COMMAND[os]}</code>
            <button className="btn shrink-0" onClick={copyCommand}>{copied ? t.addMachine.copiedShort : t.addMachine.copy}</button>
          </div>
          {os === 'linux' && <div className="mt-2 text-[13px] text-slate-500 dark:text-slate-400">{t.addMachine.linuxNote}</div>}
        </li>
        <li>{t.addMachine.step3}</li>
      </ol>
      <p className="mt-4 text-[13px] text-slate-500 dark:text-slate-400">{t.addMachine.warning}</p>
      <div className="mt-5 flex justify-end">
        <button className="btn" onClick={onClose}>{t.common.close}</button>
      </div>
    </Dialog>
  )
}
