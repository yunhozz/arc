{
  "targets": [{
    "target_name": "arc_safe_fs",
    "sources": ["binding.c"],
    "defines": ["NAPI_VERSION=8"],
    "xcode_settings": {"MACOSX_DEPLOYMENT_TARGET": "13.0"},
    "conditions": [["OS=='win'", {
      "sources!": ["binding.c"],
      "sources": ["binding_win.c"],
      "libraries": ["advapi32.lib", "bcrypt.lib"],
      "defines": ["_WIN32_WINNT=0x0A00", "NTDDI_VERSION=0x0A000006"],
      "msvs_settings": {"VCCLCompilerTool": {"WarningLevel": 4}}
    }]]
  }, {
    "target_name": "arc-launcher",
    "conditions": [["OS=='win'", {
      "type": "executable",
      "sources": ["launcher_win.c"],
      "libraries": ["shell32.lib"],
      "defines": ["_WIN32_WINNT=0x0A00", "NTDDI_VERSION=0x0A000006"],
      "msvs_settings": {
        "VCCLCompilerTool": {"WarningLevel": 4},
        "VCLinkerTool": {
          "SubSystem": 2,
          "AdditionalOptions": ["/SUBSYSTEM:WINDOWS", "/ENTRY:wWinMainCRTStartup"]
        }
      }
    }, {"type": "none"}]]
  }, {
    "target_name": "arc-sandbox",
    "conditions": [["OS=='linux'", {
      "type": "executable",
      "sources": ["sandbox_linux.c"]
    }, {"type": "none"}]]
  }]
}
