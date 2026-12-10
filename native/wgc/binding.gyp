{
  "targets": [
    {
      "target_name": "wgc",
      "sources": ["wgc.cc"],
      "libraries": ["d3d11.lib", "dxgi.lib", "dwmapi.lib", "windowsapp.lib"],
      "msvs_settings": {
        "VCCLCompilerTool": {
          "ExceptionHandling": 1,
          "AdditionalOptions": ["/std:c++20", "/permissive-"]
        }
      }
    }
  ]
}
