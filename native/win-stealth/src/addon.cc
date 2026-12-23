#include <node_api.h>

#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

#include "win_stealth.h"

namespace {

napi_value MakeBool(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

napi_value ApplyWindowShieldFn(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc < 2) {
    return MakeBool(env, false);
  }

  bool isBuffer = false;
  if (napi_is_buffer(env, args[0], &isBuffer) != napi_ok || !isBuffer) {
    return MakeBool(env, false);
  }

  void* data = nullptr;
  size_t length = 0;
  if (napi_get_buffer_info(env, args[0], &data, &length) != napi_ok || !data ||
      length < sizeof(uintptr_t)) {
    return MakeBool(env, false);
  }

  uintptr_t hwndValue = 0;
  std::memcpy(&hwndValue, data, sizeof(uintptr_t));

  bool enabled = false;
  if (napi_get_value_bool(env, args[1], &enabled) != napi_ok) {
    return MakeBool(env, false);
  }

  return MakeBool(env, win_stealth::ApplyWindowShield(hwndValue, enabled));
}

napi_value ApplyProcessMitigationsFn(napi_env env, napi_callback_info /*info*/) {
  return MakeBool(env, win_stealth::ApplyProcessMitigations());
}

napi_value DisguiseAudioSessionsFn(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_value result;
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc < 1) {
    napi_create_int32(env, 0, &result);
    return result;
  }

  bool isArray = false;
  if (napi_is_array(env, args[0], &isArray) != napi_ok || !isArray) {
    napi_create_int32(env, 0, &result);
    return result;
  }

  uint32_t len = 0;
  if (napi_get_array_length(env, args[0], &len) != napi_ok) {
    napi_create_int32(env, 0, &result);
    return result;
  }

  std::vector<uint32_t> pids;
  pids.reserve(len);
  for (uint32_t i = 0; i < len; ++i) {
    napi_value item;
    if (napi_get_element(env, args[0], i, &item) != napi_ok) continue;
    uint32_t pid = 0;
    if (napi_get_value_uint32(env, item, &pid) == napi_ok && pid != 0) {
      pids.push_back(pid);
    }
  }

  int count = win_stealth::DisguiseAudioSessions(pids);
  napi_create_int32(env, count, &result);
  return result;
}

napi_value WriteClipboardExcludedFn(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc < 1) {
    return MakeBool(env, false);
  }

  size_t charLen = 0;
  if (napi_get_value_string_utf16(env, args[0], nullptr, 0, &charLen) != napi_ok) {
    return MakeBool(env, false);
  }

  std::u16string text;
  if (charLen > 0) {
    std::vector<char16_t> buf(charLen + 1, u'\0');
    size_t copied = 0;
    if (napi_get_value_string_utf16(env, args[0], buf.data(), buf.size(), &copied) != napi_ok) {
      return MakeBool(env, false);
    }
    text.assign(buf.data(), copied);
  }

  return MakeBool(env, win_stealth::WriteClipboardExcluded(text));
}

napi_value ApplyPebDisguiseFn(napi_env env, napi_callback_info /*info*/) {
  return MakeBool(env, win_stealth::ApplyPebDisguise());
}

napi_value DetectEdrFn(napi_env env, napi_callback_info /*info*/) {
  win_stealth::EdrDetectionResult detection = win_stealth::DetectEdr();

  napi_value obj;
  napi_create_object(env, &obj);

  napi_value domainJoined = MakeBool(env, detection.domainJoined);
  napi_set_named_property(env, obj, "domainJoined", domainJoined);

  napi_value list;
  napi_create_array_with_length(env, detection.edrProcesses.size(), &list);
  for (size_t i = 0; i < detection.edrProcesses.size(); ++i) {
    const auto& name = detection.edrProcesses[i];
    napi_value str;
    napi_create_string_utf8(env, name.c_str(), name.size(), &str);
    napi_set_element(env, list, static_cast<uint32_t>(i), str);
  }
  napi_set_named_property(env, obj, "edrProcesses", list);

  return obj;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor descriptors[] = {
      {"applyWindowShield", nullptr, ApplyWindowShieldFn, nullptr, nullptr, nullptr, napi_default,
       nullptr},
      {"applyProcessMitigations", nullptr, ApplyProcessMitigationsFn, nullptr, nullptr, nullptr,
       napi_default, nullptr},
      {"disguiseAudioSessions", nullptr, DisguiseAudioSessionsFn, nullptr, nullptr, nullptr,
       napi_default, nullptr},
      {"writeClipboardExcluded", nullptr, WriteClipboardExcludedFn, nullptr, nullptr, nullptr,
       napi_default, nullptr},
      {"applyPebDisguise", nullptr, ApplyPebDisguiseFn, nullptr, nullptr, nullptr, napi_default,
       nullptr},
      {"detectEdr", nullptr, DetectEdrFn, nullptr, nullptr, nullptr, napi_default, nullptr},
  };

  napi_define_properties(env, exports, sizeof(descriptors) / sizeof(descriptors[0]), descriptors);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
