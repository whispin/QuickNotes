#include "win_stealth.h"

#include <windows.h>

namespace win_stealth {

bool ApplyProcessMitigations() {
  bool anyApplied = false;

  // Only enable policies compatible with Chromium/V8 JIT, Electron handles, and audio drivers.
  PROCESS_MITIGATION_EXTENSION_POINT_DISABLE_POLICY extPolicy = {};
  extPolicy.DisableExtensionPoints = 1;
  if (SetProcessMitigationPolicy(ProcessExtensionPointDisablePolicy, &extPolicy,
                                 sizeof(extPolicy))) {
    anyApplied = true;
  }

  PROCESS_MITIGATION_IMAGE_LOAD_POLICY imagePolicy = {};
  imagePolicy.NoRemoteImages = 1;
  imagePolicy.NoLowMandatoryLabelImages = 1;
  imagePolicy.PreferSystem32Images = 1;
  if (SetProcessMitigationPolicy(ProcessImageLoadPolicy, &imagePolicy, sizeof(imagePolicy))) {
    anyApplied = true;
  }

  return anyApplied;
}

}  // namespace win_stealth
