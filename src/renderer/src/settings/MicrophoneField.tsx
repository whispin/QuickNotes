import { useEffect, useState } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useSettingsStore } from '@/lib/store/settings'
import { cn } from '@/lib/utils'
import { Field } from './components'

/** The user's own microphone, one choice shared by both modes' second audio source */
export function MicrophoneSelect({ className }: { className?: string }) {
  const { conversationMicrophoneDeviceId, updateSetting } = useSettingsStore()
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([])
  useEffect(() => {
    // Enumerating does not request microphone permission; starting own speech does.
    void navigator.mediaDevices.enumerateDevices().then(
      (devices) => setMicrophones(devices.filter((d) => d.kind === 'audioinput')),
      () => setMicrophones([])
    )
  }, [])

  return (
    <Select
      value={conversationMicrophoneDeviceId || 'default'}
      onValueChange={(val) =>
        updateSetting('conversationMicrophoneDeviceId', val === 'default' ? '' : val)
      }
    >
      <SelectTrigger className={cn('bg-white', className)}>
        <SelectValue placeholder="系统默认麦克风" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="default">系统默认麦克风</SelectItem>
        {microphones
          .filter((d) => d.deviceId && d.deviceId !== 'default')
          .map((d) => (
            <SelectItem key={d.deviceId} value={d.deviceId}>
              {d.label || d.deviceId}
            </SelectItem>
          ))}
        {conversationMicrophoneDeviceId &&
          !microphones.some((d) => d.deviceId === conversationMicrophoneDeviceId) && (
            <SelectItem value={conversationMicrophoneDeviceId}>
              {conversationMicrophoneDeviceId}（已保存）
            </SelectItem>
          )}
      </SelectContent>
    </Select>
  )
}

export function MicrophoneField({ note }: { note: string }) {
  return (
    <Field label="自己的麦克风" note={note}>
      <MicrophoneSelect className="w-60 shrink-0" />
    </Field>
  )
}
