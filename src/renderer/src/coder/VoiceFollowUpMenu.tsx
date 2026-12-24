import { Check, Mic, MicOff } from 'lucide-react'
import { Link } from 'react-router'
import { voiceApiKey, voiceKeyLabel } from '../../../shared/transcription'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useSettingsStore } from '@/lib/store/settings'
import { cn } from '@/lib/utils'
import { MicrophoneSelect } from '@/settings/MicrophoneField'

const CHOICES = [
  { value: 'off', label: '关闭' },
  { value: 'system', label: '仅扬声器' },
  { value: 'dual', label: '麦克风 + 扬声器' }
] as const

/**
 * 语音自动追问 and the audio it listens to, in the status bar so they can be
 * changed while answering. No `title` anywhere: a native tooltip draws outside
 * the window's content protection
 */
export function VoiceFollowUpMenu() {
  const settings = useSettingsStore()
  const { screenshotVoiceFollowUp, screenshotAudioMode, updateSetting } = settings
  const choice = screenshotVoiceFollowUp ? screenshotAudioMode : 'off'
  const Icon = choice === 'off' ? MicOff : Mic

  const choose = (value: (typeof CHOICES)[number]['value']) => {
    if (value !== 'off') updateSetting('screenshotAudioMode', value)
    updateSetting('screenshotVoiceFollowUp', value !== 'off')
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label="语音追问"
          className="h-7 px-2.5 text-xs cursor-pointer"
        >
          <Icon className="w-4 h-4" />
          <span className="max-[720px]:hidden">
            语音追问：{CHOICES.find(({ value }) => value === choice)?.label}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="space-y-2 p-2">
        <div role="radiogroup" aria-label="语音追问">
          {CHOICES.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={choice === value}
              onClick={() => choose(value)}
              className="flex w-full cursor-pointer items-center justify-between rounded-sm px-2 py-1.5 text-sm hover:bg-accent"
            >
              {label}
              <Check className={cn('size-4', choice !== value && 'invisible')} />
            </button>
          ))}
        </div>
        {choice === 'dual' && (
          <div className="space-y-1 px-2">
            <div className="text-xs">自己的麦克风</div>
            <MicrophoneSelect className="w-full" />
          </div>
        )}
        <p className="px-2 text-xs leading-relaxed opacity-70">
          开启后，对方说完一句话就自动追问，每次都带截图调用
          AI，会产生费用。麦克风一路另计识别费用，建议戴耳机。监听中切换会重新开始监听。
        </p>
        {choice !== 'off' && !voiceApiKey(settings) && (
          <Link to="/settings?tab=voice" className="block px-2 text-xs text-blue-700 underline">
            需要先填写{voiceKeyLabel(settings)}
          </Link>
        )}
      </PopoverContent>
    </Popover>
  )
}
