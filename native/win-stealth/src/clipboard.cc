#include "win_stealth.h"

#include <windows.h>

#include <cstring>

namespace win_stealth {
namespace {

void SetClipboardDwordFormat(const wchar_t* formatName, DWORD value) {
  UINT format = RegisterClipboardFormatW(formatName);
  if (format == 0) return;
  HGLOBAL mem = GlobalAlloc(GMEM_MOVEABLE, sizeof(DWORD));
  if (!mem) return;
  void* locked = GlobalLock(mem);
  if (locked) {
    *static_cast<DWORD*>(locked) = value;
    GlobalUnlock(mem);
    if (!SetClipboardData(format, mem)) {
      GlobalFree(mem);
    }
  } else {
    GlobalFree(mem);
  }
}

}  // namespace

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
      // Block third-party clipboard monitors, local Win+V Clipboard History, and Cloud Clipboard sync.
      SetClipboardDwordFormat(L"ExcludeClipboardContentFromMonitorProcessing", 0);
      SetClipboardDwordFormat(L"CanIncludeInClipboardHistory", 0);
      SetClipboardDwordFormat(L"CanUploadToCloudClipboard", 0);
    }
  }

  CloseClipboard();
  return ok;
}

}  // namespace win_stealth
