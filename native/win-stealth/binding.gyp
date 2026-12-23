{
  "targets": [
    {
      "target_name": "win_stealth",
      "defines": [
        "NAPI_VERSION=8",
        "UNICODE",
        "_UNICODE",
        "WIN32_LEAN_AND_MEAN",
        "NOMINMAX"
      ],
      "conditions": [
        [
          "OS=='win'",
          {
            "sources": [
              "src/addon.cc",
              "src/window_shield.cc",
              "src/process_hardening.cc",
              "src/audio_session.cc",
              "src/clipboard.cc",
              "src/peb_disguise.cc"
            ],
            "libraries": [
              "-ldwmapi.lib",
              "-lcomctl32.lib",
              "-lole32.lib",
              "-luser32.lib",
              "-lkernel32.lib"
            ],
            "msvs_settings": {
              "VCCLCompilerTool": {
                "AdditionalOptions": ["/std:c++17", "/EHsc", "/utf-8"],
                "WarningLevel": 3
              }
            }
          }
        ]
      ]
    }
  ]
}
