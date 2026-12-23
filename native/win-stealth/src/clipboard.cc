#include "win_stealth.h"

#include <windows.h>

#include <cstring>

namespace win_stealth {

bool WriteClipboardExcluded(const std::u16string& text) {
  bool opened = false;
  for (int attempt = 0; attempt < 3; ++attempt) {
    if (OpenClipboard(nullptr)) {
      opened = true;
      break;
    }
    Sleep(5);
  }
  if (!opened) return false;

  bool ok = false;
  if (EmptyClipboard()) {
    const size_t bytes = (text.size() + 1) * sizeof(char16_t);
    HGLOBAL textMem = GlobalAlloc(GMEM_MOVEABLE, bytes);
    if (textMem) {
      void* locked = GlobalLock(textMem);
      if (locked) {
        if (!text.empty()) {
          std::memcpy(locked, text.data(), text.size() * sizeof(char16_t));
        }
        static_cast<char16_t*>(locked)[text.size()] = u'\0';
        GlobalUnlock(textMem);

        if (SetClipboardData(CF_UNICODETEXT, textMem)) {
          // Ownership transferred to the clipboard; do not free textMem.
          ok = true;
        } else {
          GlobalFree(textMem);
        }
      } else {
        GlobalFree(textMem);
      }
    }

    if (ok) {
      UINT excludeFormat =
          RegisterClipboardFormatW(L"ExcludeClipboardContentFromMonitorProcessing");
      if (excludeFormat != 0) {
        HGLOBAL flagMem = GlobalAlloc(GMEM_MOVEABLE, sizeof(DWORD));
        if (flagMem) {
          void* lockedFlag = GlobalLock(flagMem);
          if (lockedFlag) {
            *static_cast<DWORD*>(lockedFlag) = 0;
            GlobalUnlock(flagMem);
            if (!SetClipboardData(excludeFormat, flagMem)) {
              GlobalFree(flagMem);
            }
          } else {
            GlobalFree(flagMem);
          }
        }
      }
    }
  }

  CloseClipboard();
  return ok;
}

}  // namespace win_stealth
