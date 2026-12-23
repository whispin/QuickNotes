#include "win_stealth.h"

#include <windows.h>
#include <commctrl.h>
#include <dwmapi.h>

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

}  // namespace

bool ApplyWindowShield(uintptr_t hwndValue, bool enabled) {
  if (hwndValue == 0) return false;
  HWND hwnd = reinterpret_cast<HWND>(hwndValue);
  if (!IsWindow(hwnd)) return false;

  // Update official DWM thumbnail and Peek exclusion attributes dynamically with stealth state.
  if (enabled) {
    BOOL disable = FALSE;
    BOOL exclude = TRUE;
    DwmSetWindowAttribute(hwnd, DWMWA_HAS_ICONIC_BITMAP, &disable, sizeof(disable));
    DwmSetWindowAttribute(hwnd, DWMWA_FORCE_ICONIC_REPRESENTATION, &disable, sizeof(disable));
    DwmSetWindowAttribute(hwnd, DWMWA_EXCLUDED_FROM_PEEK, &exclude, sizeof(exclude));
  } else {
    BOOL exclude = FALSE;
    DwmSetWindowAttribute(hwnd, DWMWA_EXCLUDED_FROM_PEEK, &exclude, sizeof(exclude));
  }

  BOOL ok = SetWindowSubclass(hwnd, ShieldSubclassProc, kShieldSubclassId, enabled ? 1 : 0);
  return ok != FALSE;
}

}  // namespace win_stealth
