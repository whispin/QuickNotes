import { toast } from 'sonner'
import { THINKING_LEVEL_LABELS } from '@/lib/api-profiles'
import { useSettingsStore } from '@/lib/store/settings'
import { nextThinkingLevel, thinkingLevelOf, thinkingLevelPatch } from '../../../shared/api-profile'

/**
 * Cycle the thinking level (`关闭 → 默认 → 低 → 中 → 高 → 关闭`) on the
 * profile currently assigned to 对话模式.
 */
export function cycleConversationThinkingLevel(): void {
  const state = useSettingsStore.getState()
  const profile = state.apiProfiles.find((p) => p.id === state.conversationProfileId)
  const current = thinkingLevelOf(profile ?? state)
  const next = nextThinkingLevel(current)
  const patch = thinkingLevelPatch(next)

  if (profile) state.updateProfile(profile.id, patch)
  else state.updateCredential(patch)

  const shared = profile && state.screenshotProfileId === profile.id
  const target = profile
    ? `${profile.name || profile.model || '当前配置'}${shared ? '（与截图模式共用）' : ''}`
    : '当前配置'

  toast(`思考等级已切换为「${THINKING_LEVEL_LABELS[next]}」`, {
    description: `${target}：下次生成生效`,
    duration: 2500
  })
}
