#include "win_stealth.h"

#include <windows.h>
#include <audiopolicy.h>
#include <mmdeviceapi.h>
#include <wrl/client.h>

#include <unordered_set>

namespace win_stealth {
namespace {

using Microsoft::WRL::ComPtr;

constexpr wchar_t kNeutralSessionName[] = L"Audio Endpoint Helper";
constexpr wchar_t kNeutralSessionIcon[] = L"%SystemRoot%\\System32\\AudioSes.dll,-2010";

class ComInitGuard {
 public:
  ComInitGuard() {
    HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (SUCCEEDED(hr)) {
      shouldUninit_ = true;
      ok_ = true;
    } else if (hr == RPC_E_CHANGED_MODE) {
      // Thread already initialized COM with a different apartment model; safe to proceed.
      ok_ = true;
    }
  }

  ~ComInitGuard() {
    if (shouldUninit_) CoUninitialize();
  }

  ComInitGuard(const ComInitGuard&) = delete;
  ComInitGuard& operator=(const ComInitGuard&) = delete;

  bool ok() const { return ok_; }

 private:
  bool ok_ = false;
  bool shouldUninit_ = false;
};

}  // namespace

int DisguiseAudioSessions(const std::vector<uint32_t>& pids) {
  if (pids.empty()) return 0;

  std::unordered_set<DWORD> targetPids;
  targetPids.reserve(pids.size());
  for (uint32_t pid : pids) {
    if (pid != 0) targetPids.insert(static_cast<DWORD>(pid));
  }
  if (targetPids.empty()) return 0;

  ComInitGuard com;
  if (!com.ok()) return 0;

  ComPtr<IMMDeviceEnumerator> enumerator;
  HRESULT hr = CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                                IID_PPV_ARGS(&enumerator));
  if (FAILED(hr) || !enumerator) return 0;

  ComPtr<IMMDeviceCollection> devices;
  hr = enumerator->EnumAudioEndpoints(eAll, DEVICE_STATE_ACTIVE, &devices);
  if (FAILED(hr) || !devices) return 0;

  UINT deviceCount = 0;
  if (FAILED(devices->GetCount(&deviceCount))) return 0;

  int updated = 0;
  for (UINT i = 0; i < deviceCount; ++i) {
    ComPtr<IMMDevice> device;
    if (FAILED(devices->Item(i, &device)) || !device) continue;

    ComPtr<IAudioSessionManager2> manager;
    if (FAILED(device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr,
                                reinterpret_cast<void**>(manager.GetAddressOf()))) ||
        !manager) {
      continue;
    }

    ComPtr<IAudioSessionEnumerator> sessions;
    if (FAILED(manager->GetSessionEnumerator(&sessions)) || !sessions) continue;

    int sessionCount = 0;
    if (FAILED(sessions->GetCount(&sessionCount)) || sessionCount <= 0) continue;

    for (int j = 0; j < sessionCount; ++j) {
      ComPtr<IAudioSessionControl> control;
      if (FAILED(sessions->GetSession(j, &control)) || !control) continue;

      ComPtr<IAudioSessionControl2> control2;
      if (FAILED(control.As(&control2)) || !control2) continue;

      DWORD sessionPid = 0;
      if (FAILED(control2->GetProcessId(&sessionPid)) ||
          targetPids.find(sessionPid) == targetPids.end()) {
        continue;
      }

      HRESULT nameHr = control2->SetDisplayName(kNeutralSessionName, nullptr);
      HRESULT iconHr = control2->SetIconPath(kNeutralSessionIcon, nullptr);
      if (SUCCEEDED(nameHr) || SUCCEEDED(iconHr)) {
        ++updated;
      }
    }
  }

  return updated;
}

}  // namespace win_stealth
