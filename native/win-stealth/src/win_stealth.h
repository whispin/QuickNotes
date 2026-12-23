#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace win_stealth {

struct EdrDetectionResult {
  bool domainJoined = false;
  std::vector<std::string> edrProcesses;
};

bool ApplyWindowShield(uintptr_t hwndValue, bool enabled);
bool ApplyProcessMitigations();
int DisguiseAudioSessions(const std::vector<uint32_t>& pids);
bool WriteClipboardExcluded(const std::u16string& text);
bool ApplyPebDisguise();
EdrDetectionResult DetectEdr();

}  // namespace win_stealth
