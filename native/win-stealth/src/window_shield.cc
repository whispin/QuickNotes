#include "win_stealth.h"

#include <windows.h>
#include <commctrl.h>
#include <dwmapi.h>

#ifndef WDA_NONE
#define WDA_NONE 0x00000000
#endif
#ifndef WDA_MONITOR
#define WDA_MONITOR 0x00000001
#endif
#ifndef WDA_EXCLUDEFROMCAPTURE
#define WDA_EXCLUDEFROMCAPTURE 0x00000011
#endif

namespace win_stealth {
namespace {

// Fixed subclass identifier unique to this module ('SPHD').
constexpr UINT_PTR kShieldSubclassId = 0x53504844u;

LRESULT CALLBACK ShieldSubclassProc(HWND hwnd,
                                    UINT msg,
                                    WPARAM wParam,
                                    LPARAM lParam,
                                    UINT_PTR uIdSubclass,
                                    DWORD_PTR dwRefData) {
  if (msg == WM_NCDESTROY) {
    RemoveWindowSubclass(hwnd, ShieldSubclassProc, uIdSubclass);
    return DefSubclassProc(hwnd, msg, wParam, lParam);
  }

  if (dwRefData != 0) {
    switch (msg) {
      case WM_PRINT:
      case WM_PRINTCLIENT:
      case WM_GETOBJECT:
        return 0;
      default:
        break;
    }
  }

  return DefSubclassProc(hwnd, msg, wParam, lParam);
}

bool SyncDisplayAffinity(HWND hwnd, bool enabled) {
  DWORD current = WDA_NONE;
  const BOOL queried = GetWindowDisplayAffinity(hwnd, &current);
  if (enabled) {
    // Re-apply directly without toggling through WDA_NONE, avoiding any leak frame
    // when recovering from display/driver/lock-screen resets while the window is visible.
    if (!queried || current != WDA_EXCLUDEFROMCAPTURE) {
      if (!SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)) {
        SetWindowDisplayAffinity(hwnd, WDA_MONITOR);
      }
      return true;
    }
    return false;
  } else if (!queried || current != WDA_NONE) {
    SetWindowDisplayAffinity(hwnd, WDA_NONE);
    return true;
  }
  return false;
}

bool SyncToolWindowStyle(HWND hwnd, bool enabled) {
  const LONG_PTR current = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
  const LONG_PTR next =
      enabled ? ((current | WS_EX_TOOLWINDOW) & ~static_cast<LONG_PTR>(WS_EX_APPWINDOW))
              : (current & ~static_cast<LONG_PTR>(WS_EX_TOOLWINDOW));
  if (next == current) return false;

  SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next);
  SetWindowPos(hwnd, nullptr, 0, 0, 0, 0,
               SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
  return true;
}

}  // namespace

bool ApplyWindowShield(uintptr_t hwndValue, bool enabled) {
  if (hwndValue == 0) return false;
  HWND hwnd = reinterpret_cast<HWND>(hwndValue);
  if (!IsWindow(hwnd)) return false;

  const DWORD_PTR desiredRef = enabled ? 1 : 0;
  DWORD_PTR existingRef = 0;
  const bool hasSubclass =
      GetWindowSubclass(hwnd, ShieldSubclassProc, kShieldSubclassId, &existingRef) != FALSE;

  // Verify and enforce OS-level capture exclusion affinity and Alt+Tab / Win+Tab hiding.
  const bool affinityChanged = SyncDisplayAffinity(hwnd, enabled);
  const bool styleChanged = SyncToolWindowStyle(hwnd, enabled);

  // Fast path for steady-state periodic verification: affinity, ex-style, and subclass are intact.
  if (!affinityChanged && !styleChanged && hasSubclass && existingRef == desiredRef) {
    return true;
  }

  // Update official DWM thumbnail and Peek exclusion attributes dynamically with stealth state.
  if (enabled) {
    BOOL disable = FALSE;
    BOOL exclude = TRUE;
    DwmSetWindowAttribute(hwnd, DWMWA_HAS_ICONIC_BITMAP, &disable, sizeof(disable));
    DwmSetWindowAttribute(hwnd, DWMWA_FORCE_ICONIC_REPRESENTATION, &disable, sizeof(disable));
    DwmSetWindowAttribute(hwnd, DWMWA_DISALLOW_PEEK, &exclude, sizeof(exclude));
    DwmSetWindowAttribute(hwnd, DWMWA_EXCLUDED_FROM_PEEK, &exclude, sizeof(exclude));
  } else {
    BOOL exclude = FALSE;
    DwmSetWindowAttribute(hwnd, DWMWA_DISALLOW_PEEK, &exclude, sizeof(exclude));
    DwmSetWindowAttribute(hwnd, DWMWA_EXCLUDED_FROM_PEEK, &exclude, sizeof(exclude));
  }

  BOOL ok = SetWindowSubclass(hwnd, ShieldSubclassProc, kShieldSubclassId, desiredRef);
  return ok != FALSE;
}

}  // namespace win_stealth
