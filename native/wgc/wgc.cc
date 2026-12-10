// WGC window capture that closes its sessions

#include <node_api.h>

#include <windows.h>
#include <d3d11.h>
#include <dxgi.h>
#include <dwmapi.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Metadata.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>

#include <algorithm>
#include <mutex>
#include <string>
#include <vector>

namespace wgc = winrt::Windows::Graphics::Capture;
namespace wdx = winrt::Windows::Graphics::DirectX;

// a device per capture strands handles
static std::mutex lock;
static winrt::com_ptr<ID3D11Device> d3d;
static winrt::com_ptr<ID3D11DeviceContext> ctx;
static wdx::Direct3D11::IDirect3DDevice device{nullptr};

struct Job {
  napi_async_work work;
  napi_deferred deferred;
  HWND hwnd;
  int width = 0;
  int height = 0;
  std::vector<uint8_t> pixels;
  std::string error;
};

static void EnsureDevice() {
  if (device) return;
  winrt::check_hresult(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                                         nullptr, 0, D3D11_SDK_VERSION, d3d.put(), nullptr, ctx.put()));
  winrt::com_ptr<::IInspectable> inspectable;
  winrt::check_hresult(CreateDirect3D11DeviceFromDXGIDevice(d3d.as<IDXGIDevice>().get(), inspectable.put()));
  device = inspectable.as<wdx::Direct3D11::IDirect3DDevice>();
}

// an unclosed pool keeps the device alive
struct Open {
  wgc::Direct3D11CaptureFramePool pool{nullptr};
  wgc::GraphicsCaptureSession session{nullptr};
  winrt::event_token token{};
  HANDLE arrived = CreateEventW(nullptr, TRUE, FALSE, nullptr);

  void Close() {
    if (pool && token.value) pool.FrameArrived(token);
    token = {};
    if (pool) pool.Close();
    if (session) session.Close();
    pool = nullptr;
    session = nullptr;
  }

  ~Open() {
    try {
      Close();
    } catch (...) {
    }
    CloseHandle(arrived);
  }
};

static void Grab(Job* job) {
  EnsureDevice();
  auto interop = winrt::get_activation_factory<wgc::GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
  wgc::GraphicsCaptureItem item{nullptr};
  winrt::check_hresult(interop->CreateForWindow(job->hwnd, winrt::guid_of<wgc::GraphicsCaptureItem>(), winrt::put_abi(item)));

  Open open;
  open.pool = wgc::Direct3D11CaptureFramePool::CreateFreeThreaded(device, wdx::DirectXPixelFormat::B8G8R8A8UIntNormalized, 1, item.Size());
  open.session = open.pool.CreateCaptureSession(item);
  open.session.IsCursorCaptureEnabled(false);
  open.session.IsBorderRequired(false);
  HANDLE arrived = open.arrived;
  open.token = open.pool.FrameArrived([arrived](auto&&, auto&&) { SetEvent(arrived); });
  open.session.StartCapture();
  bool got = WaitForSingleObject(arrived, 1000) == WAIT_OBJECT_0;

  auto frame = got ? open.pool.TryGetNextFrame() : nullptr;
  if (!frame) {
    job->error = "no frame";
    return;
  }

  auto access = frame.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
  winrt::com_ptr<ID3D11Texture2D> texture;
  winrt::check_hresult(access->GetInterface(winrt::guid_of<ID3D11Texture2D>(), texture.put_void()));
  D3D11_TEXTURE2D_DESC desc{};
  texture->GetDesc(&desc);
  auto content = frame.ContentSize();
  UINT w = std::min((UINT)content.Width, desc.Width);
  UINT h = std::min((UINT)content.Height, desc.Height);

  desc.Width = w;
  desc.Height = h;
  desc.MipLevels = 1;
  desc.ArraySize = 1;
  desc.SampleDesc = {1, 0};
  desc.Usage = D3D11_USAGE_STAGING;
  desc.BindFlags = 0;
  desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  desc.MiscFlags = 0;
  winrt::com_ptr<ID3D11Texture2D> staging;
  winrt::check_hresult(d3d->CreateTexture2D(&desc, nullptr, staging.put()));
  D3D11_BOX box{0, 0, 0, w, h, 1};
  ctx->CopySubresourceRegion(staging.get(), 0, 0, 0, 0, texture.get(), 0, &box);
  frame.Close();
  open.Close();

  D3D11_MAPPED_SUBRESOURCE mapped{};
  winrt::check_hresult(ctx->Map(staging.get(), 0, D3D11_MAP_READ, 0, &mapped));
  job->width = (int)w;
  job->height = (int)h;
  job->pixels.resize((size_t)w * h * 4);
  for (UINT y = 0; y < h; y++)
    memcpy(job->pixels.data() + (size_t)y * w * 4, (uint8_t*)mapped.pData + (size_t)y * mapped.RowPitch, (size_t)w * 4);
  ctx->Unmap(staging.get(), 0);
}

static void Execute(napi_env, void* data) {
  auto job = (Job*)data;
  try {
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
  } catch (const winrt::hresult_error&) {
  }
  std::lock_guard<std::mutex> guard(lock);
  try {
    Grab(job);
  } catch (const winrt::hresult_error& e) {
    job->error = winrt::to_string(e.message());
  } catch (...) {
    job->error = "capture failed";
  }
  // a gpu reset or driver crash kills the cached device
  if (!job->error.empty() && d3d && d3d->GetDeviceRemovedReason() != S_OK) {
    device = nullptr;
    ctx = nullptr;
    d3d = nullptr;
  }
}

static void Complete(napi_env env, napi_status, void* data) {
  auto job = (Job*)data;
  if (!job->error.empty()) {
    napi_value msg, err;
    napi_create_string_utf8(env, job->error.c_str(), NAPI_AUTO_LENGTH, &msg);
    napi_create_error(env, nullptr, msg, &err);
    napi_reject_deferred(env, job->deferred, err);
  } else {
    napi_value out, v;
    void* dst;
    napi_create_object(env, &out);
    napi_create_int32(env, job->width, &v);
    napi_set_named_property(env, out, "width", v);
    napi_create_int32(env, job->height, &v);
    napi_set_named_property(env, out, "height", v);
    napi_create_buffer_copy(env, job->pixels.size(), job->pixels.data(), &dst, &v);
    napi_set_named_property(env, out, "data", v);
    napi_resolve_deferred(env, job->deferred, out);
  }
  napi_delete_async_work(env, job->work);
  delete job;
}

static napi_value Capture(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value arg;
  napi_get_cb_info(env, info, &argc, &arg, nullptr, nullptr);
  double hwnd = 0;
  napi_get_value_double(env, arg, &hwnd);
  auto job = new Job();
  job->hwnd = (HWND)(intptr_t)hwnd;
  napi_value promise, name;
  napi_create_promise(env, &job->deferred, &promise);
  napi_create_string_utf8(env, "wgc", NAPI_AUTO_LENGTH, &name);
  napi_create_async_work(env, nullptr, name, Execute, Complete, job, &job->work);
  napi_queue_async_work(env, job->work);
  return promise;
}

struct Found {
  HWND hwnd;
  std::wstring title;
  RECT rect;
};

static BOOL CALLBACK Collect(HWND hwnd, LPARAM param) {
  if (!IsWindowVisible(hwnd) || IsIconic(hwnd)) return TRUE;
  DWORD pid = 0;
  GetWindowThreadProcessId(hwnd, &pid);
  if (pid == GetCurrentProcessId()) return TRUE;
  BOOL cloaked = FALSE;
  DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &cloaked, sizeof(cloaked));
  if (cloaked) return TRUE;
  wchar_t title[256];
  int len = GetWindowTextW(hwnd, title, 256);
  if (len <= 0) return TRUE;
  RECT r{};
  if (FAILED(DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &r, sizeof(r)))) return TRUE;
  ((std::vector<Found>*)param)->push_back({hwnd, std::wstring(title, len), r});
  return TRUE;
}

static napi_value ListWindows(napi_env env, napi_callback_info) {
  std::vector<Found> list;
  EnumWindows(Collect, (LPARAM)&list);
  napi_value arr;
  napi_create_array_with_length(env, list.size(), &arr);
  for (size_t i = 0; i < list.size(); i++) {
    napi_value o, v;
    napi_create_object(env, &o);
    napi_create_double(env, (double)(intptr_t)list[i].hwnd, &v);
    napi_set_named_property(env, o, "hwnd", v);
    napi_create_string_utf16(env, (const char16_t*)list[i].title.c_str(), list[i].title.size(), &v);
    napi_set_named_property(env, o, "title", v);
    napi_create_int32(env, list[i].rect.right - list[i].rect.left, &v);
    napi_set_named_property(env, o, "width", v);
    napi_create_int32(env, list[i].rect.bottom - list[i].rect.top, &v);
    napi_set_named_property(env, o, "height", v);
    napi_set_element(env, arr, (uint32_t)i, o);
  }
  return arr;
}

// no way to hide the yellow border before windows 11
static napi_value Supported(napi_env env, napi_callback_info) {
  bool ok = false;
  try {
    ok = wgc::GraphicsCaptureSession::IsSupported() &&
         winrt::Windows::Foundation::Metadata::ApiInformation::IsPropertyPresent(
             L"Windows.Graphics.Capture.GraphicsCaptureSession", L"IsBorderRequired");
  } catch (...) {
  }
  napi_value v;
  napi_get_boolean(env, ok, &v);
  return v;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor props[] = {
    {"capture", nullptr, Capture, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"windows", nullptr, ListWindows, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"supported", nullptr, Supported, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, 3, props);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
