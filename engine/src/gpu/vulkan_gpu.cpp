// vulkan_gpu.cpp -- batched Vulkan compute with reusable descriptor/command pools,
// inline constant arena, bounded chunked staging, and pipeline cache persistence.
//
// Compute planes remain device-local; small uniform/constant buffers and inline
// dispatch arguments use host-visible memory directly (or batched copies on
// discrete GPUs) without per-dispatch vkQueueWaitIdle stalls. Buffers released
// while referenced by an open batch enter the pending state and are reclaimed
// only after the batch fence signals.
//
// Built everywhere but Apple (Windows and Linux). The Vulkan loader is not
// linked: volk (engine/third_party/volk) opens libvulkan.so.1 / vulkan-1.dll
// at run time, so the binary needs no SDK import library and a machine with
// no Vulkan driver gets an error message rather than a loader failure.
#ifndef __APPLE__
#include "gpu.hpp"
#include "file_path.hpp"

#include "volk.h"

#if defined(__ANDROID__)
#include <android/log.h>
#include <sys/system_properties.h>
#endif

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <limits>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

namespace spk::gpu {

struct Buffer {
    VkBuffer handle = VK_NULL_HANDLE;
    VkDeviceMemory memory = VK_NULL_HANDLE;
    void* mapped = nullptr;
    size_t bytes = 0;
    VkDeviceSize allocation_bytes = 0;
    uint32_t memory_type = UINT32_MAX;
    VkMemoryPropertyFlags memory_flags = 0;
    int refs = 1;
    bool persistent = false;
    bool pending = false;
    uint64_t last_batch_seq = 0;
};

namespace {

constexpr uint32_t kWorkgroup = 256;

// Past this size an upload is memcpy'd straight into the buffer the kernels
// read, when the driver has memory that is both host visible and device local.
// The staged path needs a second allocation of the same size, and at 42 MP the
// frame is 485 MiB: the peak was 970 MiB for the length of one copy, which is
// what the Adreno 660 in this phone answered with VK_ERROR_DEVICE_LOST.
constexpr size_t kDirectUploadBytes = 32u << 20;

// Small transient constant uploads (<= 64 KiB) use host-visible device-local
// memory directly when available so uploads need zero staging copies or queue
// flushes.
constexpr size_t kSmallDirectUploadBytes = 64u << 10;

// Persistent bump-allocated arena for Arg::inline_bytes and small staged uploads.
constexpr size_t kInlineArenaBytes = 2u << 20;

// Hard cap on persistent host staging buffers for readback and large staged
// uploads so a 42 MP export never pins 300+ MiB in staging memory forever.
constexpr size_t kMaxStagingBytes = 16u << 20;

// Auto-flush threshold when pending pooled buffers can satisfy a new allocation.
// Keeps 800 px / 1600 px previews batched into 1-3 submits while capping 24-42 MP
// peak memory to 2-3 planes.
constexpr size_t kPendingAutoFlushBytes = 64u << 20;
constexpr size_t kLargePlaneFlushBytes = 32u << 20;

// Reusable descriptor pool capacities per batch.
constexpr uint32_t kDescPoolMaxSets = 512;
constexpr uint32_t kDescPoolMaxBindings = 4096;

std::string vk_error(const char* operation, VkResult result) {
    return std::string(operation) + " failed (VkResult " + std::to_string(int(result)) + ")";
}

void diagnostic_log(const char* format, ...) {
    va_list args;
    va_start(args, format);
#if defined(__ANDROID__)
    __android_log_vprint(ANDROID_LOG_INFO, "ZhaoyeVulkan", format, args);
#else
    std::vfprintf(stderr, format, args);
    std::fputc('\n', stderr);
#endif
    va_end(args);
}

bool env_flag_enabled(const char* name) {
    const char* v = std::getenv(name);
    return v && *v && std::strcmp(v, "0") != 0;
}

bool prop_flag_enabled(const char* name) {
#if defined(__ANDROID__)
    char value[PROP_VALUE_MAX] = {};
    const int n = __system_property_get(name, value);
    return n > 0 && std::strcmp(value, "0") != 0;
#else
    (void)name;
    return false;
#endif
}

struct KernelSpec { const char* name; uint32_t bindings; uint32_t workgroup; };
constexpr KernelSpec kKernels[] = {
    {"spk_math_probe", 2, 1},
    {"spk_take_rgb", 3, kWorkgroup},
    {"spk_matmul3", 4, kWorkgroup},
    {"spk_stride_sample", 3, kWorkgroup},
    {"spk_affine3", 5, kWorkgroup},
    {"spk_tc_b", 5, kWorkgroup},
    {"spk_lut2d_cubic", 5, kWorkgroup},
    {"spk_sep_fir_acc", 6, kWorkgroup},
    {"spk_iir_df_acc", 7, kWorkgroup},
    {"spk_lincomb3", 6, kWorkgroup},
    {"spk_log10_guarded", 4, kWorkgroup},
    {"spk_curves", 6, kWorkgroup},
    {"spk_couplers_correction", 7, kWorkgroup},
    {"spk_spectral_epilogue", 7, kWorkgroup},
    {"spk_print_exposure", 4, kWorkgroup},
    {"spk_cam16ucs_compress", 7, kWorkgroup},
    {"spk_cctf_encode_matrix", 4, kWorkgroup},
    {"spk_to_rgba16", 3, kWorkgroup},
    {"spk_grain_layers", 8, kWorkgroup},
    {"spk_grain_layer_one", 8, kWorkgroup},
    {"spk_grain_simple", 5, kWorkgroup},
    {"spk_lognormal_field", 3, kWorkgroup},
    {"spk_rng_probe", 4, kWorkgroup},
    {"spk_mul", 4, kWorkgroup},
    {"spk_glare_add", 5, kWorkgroup},
    {"spk_reduce_max", 3, kWorkgroup},
    {"spk_boost", 4, kWorkgroup},
    {"spk_highlight_headroom", 4, kWorkgroup},
    {"spk_bw_correct", 4, kWorkgroup},
    {"spk_edr", 5, kWorkgroup},
    {"spk_cctf_decode", 3, kWorkgroup},
    {"spk_zoom_bilinear_mirror", 3, kWorkgroup},
    {"spk_geometry_resample_df", 4, kWorkgroup},
    {"spk_lut3d_trilinear", 6, kWorkgroup},
    {"spk_di_normalise", 5, kWorkgroup},
    // Android port: the four kernels that were Metal-only. See
    // src/shaders/vulkan/spk_overscan_*.comp for the translations and
    // src/pipeline/overscan.cpp for the node bodies that dispatch them.
    {"spk_overscan_canvas", 4, kWorkgroup},
    {"spk_overscan_add_mask", 4, kWorkgroup},
    {"spk_overscan_film_present", 4, kWorkgroup},
    {"spk_overscan_light", 4, kWorkgroup},
};

const KernelSpec* find_kernel(const char* name) {
    if (!name) return nullptr;
    for (const auto& spec : kKernels) if (std::strcmp(spec.name, name) == 0) return &spec;
    return nullptr;
}

struct ComputePipeline {
    VkDescriptorSetLayout descriptors = VK_NULL_HANDLE;
    VkPipelineLayout layout = VK_NULL_HANDLE;
    VkPipeline pipeline = VK_NULL_HANDLE;
};

class VulkanGpu final : public Gpu {
public:
    explicit VulkanGpu(std::string shader_dir) : shader_dir_(std::move(shader_dir)) {
        transfer_timings_ = env_flag_enabled("SPEKTRAFILM_TRANSFER_TIMINGS");
        trace_dispatch_enabled_ =
            env_flag_enabled("SPEKTRAFILM_TRACE_DISPATCH") ||
            prop_flag_enabled("debug.zhaoye.trace");
    }

    ~VulkanGpu() override {
        if (device_) {
            {
                std::lock_guard<std::mutex> lock(dispatch_mutex_);
                std::string ignored;
                flush_locked(ignored);
            }
            vkDeviceWaitIdle(device_);
            save_pipeline_cache();
            destroy_buffer(&inline_arena_);
            destroy_buffer(&upload_staging_);
            destroy_buffer(&read_staging_);
            for (Buffer* b : deferred_destroy_) { destroy_buffer(b); delete b; }
            deferred_destroy_.clear();
            for (Buffer* b : buffers_) { destroy_buffer(b); delete b; }
            buffers_.clear();
            for (const auto& [name, p] : pipelines_) {
                (void)name;
                if (p.pipeline) vkDestroyPipeline(device_, p.pipeline, nullptr);
                if (p.layout) vkDestroyPipelineLayout(device_, p.layout, nullptr);
                if (p.descriptors) vkDestroyDescriptorSetLayout(device_, p.descriptors, nullptr);
            }
            if (pipeline_cache_) vkDestroyPipelineCache(device_, pipeline_cache_, nullptr);
            if (desc_pool_) vkDestroyDescriptorPool(device_, desc_pool_, nullptr);
            if (batch_fence_) vkDestroyFence(device_, batch_fence_, nullptr);
            if (batch_cmd_) vkFreeCommandBuffers(device_, command_pool_, 1, &batch_cmd_);
            if (command_pool_) vkDestroyCommandPool(device_, command_pool_, nullptr);
            vkDestroyDevice(device_, nullptr);
        }
        if (instance_) vkDestroyInstance(instance_, nullptr);
    }

    bool initialize(std::string& error) {
        // volkInitialize is idempotent; it only resolves the loader's entry.
        VkResult loader = volkInitialize();
        if (loader != VK_SUCCESS) {
            error = "no Vulkan loader found (libvulkan.so.1 / vulkan-1.dll); install a GPU driver "
                    "with Vulkan support, or Mesa's lavapipe for a CPU fallback";
            return false;
        }
        VkApplicationInfo app{};
        app.sType = VK_STRUCTURE_TYPE_APPLICATION_INFO;
        app.pApplicationName = "SpektraLab headless";
        app.apiVersion = VK_API_VERSION_1_0;
        VkInstanceCreateInfo create{};
        create.sType = VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO;
        create.pApplicationInfo = &app;
        VkResult result = vkCreateInstance(&create, nullptr, &instance_);
        if (result != VK_SUCCESS) { error = vk_error("vkCreateInstance", result); return false; }
        // Instance-level loading only: every device function then goes through
        // the loader's trampolines, which dispatch on the handle. That keeps
        // two engines (two VkDevices) in one process correct, which
        // volkLoadDevice's process-global table would not.
        volkLoadInstance(instance_);

        uint32_t count = 0;
        result = vkEnumeratePhysicalDevices(instance_, &count, nullptr);
        if (result != VK_SUCCESS || count == 0) {
            error = result == VK_SUCCESS ? "no Vulkan physical device" :
                                           vk_error("vkEnumeratePhysicalDevices", result);
            return false;
        }
        std::vector<VkPhysicalDevice> devices(count);
        result = vkEnumeratePhysicalDevices(instance_, &count, devices.data());
        if (result != VK_SUCCESS) { error = vk_error("vkEnumeratePhysicalDevices", result); return false; }

        // SPEKTRAFILM_VULKAN_DEVICE=<index> pins one physical device (the
        // host's --device flag sets it); otherwise prefer Discrete > Integrated > Virtual > CPU.
        int forced = -1;
        if (const char* pick = std::getenv("SPEKTRAFILM_VULKAN_DEVICE"); pick && *pick) {
            char* end = nullptr;
            const long v = std::strtol(pick, &end, 10);
            if (end == pick || *end || v < 0 || v >= long(devices.size())) {
                error = std::string("SPEKTRAFILM_VULKAN_DEVICE=") + pick + " is not a device index (0.." +
                        std::to_string(devices.size() - 1) + ")";
                return false;
            }
            forced = int(v);
        }
        int best_score = -1;
        for (size_t index = 0; index < devices.size(); ++index) {
            if (forced >= 0 && int(index) != forced) continue;
            VkPhysicalDevice candidate = devices[index];
            uint32_t families_count = 0;
            vkGetPhysicalDeviceQueueFamilyProperties(candidate, &families_count, nullptr);
            std::vector<VkQueueFamilyProperties> families(families_count);
            vkGetPhysicalDeviceQueueFamilyProperties(candidate, &families_count, families.data());
            VkPhysicalDeviceProperties properties{};
            vkGetPhysicalDeviceProperties(candidate, &properties);
            for (uint32_t i = 0; i < families_count; ++i) {
                if (!(families[i].queueFlags & VK_QUEUE_COMPUTE_BIT) || !families[i].queueCount) continue;
                int score = 1;
                switch (properties.deviceType) {
                    case VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU:   score = 4; break;
                    case VK_PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU: score = 3; break;
                    case VK_PHYSICAL_DEVICE_TYPE_VIRTUAL_GPU:    score = 2; break;
                    default:                                     score = 1; break;
                }
                if (score > best_score) {
                    best_score = score;
                    physical_ = candidate;
                    queue_family_ = i;
                    properties_ = properties;
                }
                break;
            }
        }
        if (!physical_) { error = "no Vulkan compute queue"; return false; }
        storage_range_limit_ = properties_.limits.maxStorageBufferRange;
        if (properties_.limits.maxComputeWorkGroupInvocations < kWorkgroup ||
            properties_.limits.maxComputeWorkGroupSize[0] < kWorkgroup ||
            properties_.limits.maxPerStageDescriptorStorageBuffers < 8 ||
            properties_.limits.maxDescriptorSetStorageBuffers < 8) {
            error = "Vulkan device limits are below the current shader layout";
            return false;
        }
        vkGetPhysicalDeviceMemoryProperties(physical_, &memory_properties_);

        const float priority = 1.0f;
        VkDeviceQueueCreateInfo queue_create{};
        queue_create.sType = VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO;
        queue_create.queueFamilyIndex = queue_family_;
        queue_create.queueCount = 1;
        queue_create.pQueuePriorities = &priority;
        VkDeviceCreateInfo device_create{};
        device_create.sType = VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO;
        device_create.queueCreateInfoCount = 1;
        device_create.pQueueCreateInfos = &queue_create;
        result = vkCreateDevice(physical_, &device_create, nullptr, &device_);
        if (result != VK_SUCCESS) { error = vk_error("vkCreateDevice", result); return false; }
        vkGetDeviceQueue(device_, queue_family_, 0, &queue_);

        // Probe a real storage+transfer buffer so direct_memory_type_ only
        // picks a memory type the driver actually permits for compute SSBOs
        // (e.g. Adreno 830 exposes earlier DEVICE_LOCAL|HOST_VISIBLE types
        // that are excluded from regular buffer memoryTypeBits).
        {
            uint32_t valid_type_bits = ~0u;
            VkBufferCreateInfo probe_info{};
            probe_info.sType = VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO;
            probe_info.size = 256;
            probe_info.usage = VK_BUFFER_USAGE_STORAGE_BUFFER_BIT |
                               VK_BUFFER_USAGE_TRANSFER_SRC_BIT |
                               VK_BUFFER_USAGE_TRANSFER_DST_BIT;
            probe_info.sharingMode = VK_SHARING_MODE_EXCLUSIVE;
            VkBuffer probe_buf = VK_NULL_HANDLE;
            if (vkCreateBuffer(device_, &probe_info, nullptr, &probe_buf) == VK_SUCCESS) {
                VkMemoryRequirements probe_req{};
                vkGetBufferMemoryRequirements(device_, probe_buf, &probe_req);
                valid_type_bits = probe_req.memoryTypeBits;
                vkDestroyBuffer(device_, probe_buf, nullptr);
            }
            int best_direct_score = -1;
            const VkMemoryPropertyFlags both = VkMemoryPropertyFlags(
                VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT | VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT);
            for (uint32_t i = 0; i < memory_properties_.memoryTypeCount; ++i) {
                if (!(valid_type_bits & (1u << i))) continue;
                const VkMemoryPropertyFlags flags = memory_properties_.memoryTypes[i].propertyFlags;
                if ((flags & both) != both) continue;
                if (flags & VK_MEMORY_PROPERTY_LAZILY_ALLOCATED_BIT) continue;
                int score = 0;
                if (flags & VK_MEMORY_PROPERTY_HOST_COHERENT_BIT) score += 4;
                if (flags & VK_MEMORY_PROPERTY_HOST_CACHED_BIT) score += 2;
                if (score > best_direct_score) {
                    best_direct_score = score;
                    direct_memory_type_ = i;
                }
            }
        }

        VkCommandPoolCreateInfo pool_create{};
        pool_create.sType = VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO;
        pool_create.queueFamilyIndex = queue_family_;
        pool_create.flags = VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT;
        result = vkCreateCommandPool(device_, &pool_create, nullptr, &command_pool_);
        if (result != VK_SUCCESS) { error = vk_error("vkCreateCommandPool", result); return false; }

        VkCommandBufferAllocateInfo cmd_alloc{};
        cmd_alloc.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
        cmd_alloc.commandPool = command_pool_;
        cmd_alloc.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
        cmd_alloc.commandBufferCount = 1;
        result = vkAllocateCommandBuffers(device_, &cmd_alloc, &batch_cmd_);
        if (result != VK_SUCCESS) { error = vk_error("vkAllocateCommandBuffers", result); return false; }

        VkFenceCreateInfo fence_create{};
        fence_create.sType = VK_STRUCTURE_TYPE_FENCE_CREATE_INFO;
        result = vkCreateFence(device_, &fence_create, nullptr, &batch_fence_);
        if (result != VK_SUCCESS) { error = vk_error("vkCreateFence", result); return false; }

        VkDescriptorPoolSize pool_size{VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, kDescPoolMaxBindings};
        VkDescriptorPoolCreateInfo dp_create{};
        dp_create.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO;
        dp_create.maxSets = kDescPoolMaxSets;
        dp_create.poolSizeCount = 1;
        dp_create.pPoolSizes = &pool_size;
        result = vkCreateDescriptorPool(device_, &dp_create, nullptr, &desc_pool_);
        if (result != VK_SUCCESS) { error = vk_error("vkCreateDescriptorPool", result); return false; }

        load_pipeline_cache();
        return true;
    }

    std::string device_name() const override { return properties_.deviceName; }

    // Android port: Adreno and Mali routinely fold `precise fma()` back into a
    // multiply when the operands make the residual exactly zero, so the probe
    // reports "unfused" on hardware that renders correctly. The double-float
    // kernels already carry the Dekker path for that case (specialization
    // constant 0), so the port accepts it and says so in `math_mode`. Upstream's
    // refusal is still available: set SPEKTRALAB_STRICT_FMA=1.
    static bool allow_unfused_fma_on_gpu() {
        const char* strict = std::getenv("SPEKTRALAB_STRICT_FMA");
        return !(strict && *strict == '1');
    }

    bool check_math_mode(std::string& detail) override {
        constexpr size_t n = 64;
        float input[2 * n];
        for (size_t i = 0; i < n; ++i) {
            input[2 * i] = 0.1f + 0.37f * float(i);
            input[2 * i + 1] = input[2 * i] * 0.5f + 1.0f;
        }
        std::string error;
        BufferRef src = upload(input, sizeof input, error);
        BufferRef dst = alloc(n * sizeof(float), error);
        if (!src || !dst ||
            !dispatch("spk_math_probe", {Arg::buf(src), Arg::buf(dst)}, n, error)) {
            detail = "Vulkan math probe failed: " + error;
            return false;
        }
        float got[n];
        if (!read(dst.get(), 0, got, sizeof got, error)) {
            detail = "Vulkan math probe readback failed: " + error;
            return false;
        }
        size_t exact = 0, zero = 0;
        for (size_t i = 0; i < n; ++i) {
            static_assert(std::numeric_limits<float>::digits == 24);
            static_assert(std::numeric_limits<double>::digits >= 48);
            const float a = input[2 * i], b = input[2 * i + 1];
            const float rounded = a * b;
            const float want = float(double(a) * double(b) - double(rounded));
            if (want == 0.0f) continue;   // carries no information either way
            if (got[i] == want) ++exact;
            else if (got[i] == 0.0f) ++zero;
            else {
                char got_want[96];
                std::snprintf(got_want, sizeof got_want, " (got %.9g, want %.9g)", double(got[i]), double(want));
                detail = "Vulkan math probe differs from exact product residual at index " + std::to_string(i) + got_want;
                return false;
            }
        }
        if (exact && !zero) {
            fused_fma_ = 1;
            detail = "Vulkan probe passed (precise product + fused fma; full shader parity pending)";
            return true;
        }
        if (zero && !exact &&
            (properties_.deviceType == VK_PHYSICAL_DEVICE_TYPE_CPU || allow_unfused_fma_on_gpu())) {
            fused_fma_ = 0;
            detail = properties_.deviceType == VK_PHYSICAL_DEVICE_TYPE_CPU
                         ? "Vulkan probe passed on a CPU device with unfused fma (double-float kernels "
                           "use an exact Dekker product; full shader parity pending)"
                         : "Vulkan probe passed with unfused fma on a GPU (the device folds precise fma "
                           "back to a multiply; double-float kernels take the exact Dekker product). "
                           "Set SPEKTRALAB_STRICT_FMA=1 to refuse this.";
            if (properties_.deviceType == VK_PHYSICAL_DEVICE_TYPE_CPU) probe_cpu_storage_range(detail);
            return true;
        }
        if (!exact && !zero) { detail = "Vulkan math probe produced no informative residuals"; return false; }
        detail = zero && exact ? "Vulkan math probe: fma is fused for some lanes and not others"
                               : "Vulkan math probe: fma is not fused on a GPU device (fast or contracted math?)";
        return false;
    }

    void probe_cpu_storage_range(std::string& detail) {
        if (const char* strict = std::getenv("SPEKTRAFILM_VULKAN_STRICT_LIMITS"); strict && *strict == '1') return;
        const VkDeviceSize advertised = properties_.limits.maxStorageBufferRange;
        if (advertised >= 0xFFFFFFF0ull) return;
        const size_t n = size_t(advertised / 12) + (size_t(1) << 20);
        if ((n + 255) / 256 > properties_.limits.maxComputeWorkGroupCount[0]) return;
        std::vector<float> input(n * 4);
        auto pattern = [](size_t i) { return float(uint32_t(i * 2654435761u) >> 8); };
        for (size_t i = 0; i < input.size(); ++i) input[i] = pattern(i);
        std::string error;
        bool ok = false;
        {
            BufferRef in = upload(input.data(), input.size() * 4, error);
            BufferRef out = alloc(n * 12, error);
            const uint32_t meta[2] = {uint32_t(n), 4u};
            if (in && out) {
                storage_range_limit_.store(VkDeviceSize(n) * 16, std::memory_order_relaxed);   // this one dispatch only
                const bool ran = dispatch("spk_take_rgb", {Arg::buf(in), Arg::inline_bytes(meta, 2), Arg::buf(out)},
                                          n, error);
                storage_range_limit_.store(advertised, std::memory_order_relaxed);
                std::vector<float> got(n * 3);
                if (ran && read(out.get(), 0, got.data(), n * 12, error)) {
                    ok = true;
                    for (size_t i = 0; ok && i < n; ++i)
                        for (size_t c = 0; c < 3; ++c)
                            if (got[3 * i + c] != pattern(4 * i + c)) { ok = false; break; }
                }
            }
        }
        trim_pool(0);
        if (!ok) return;
        storage_range_limit_.store(0xFFFFFFFCull, std::memory_order_relaxed);
        detail += "; storage buffers past the advertised " + std::to_string(advertised >> 20) +
                  " MiB maxStorageBufferRange verified by probe on this CPU device";
    }

    void begin_frame() override {
        std::lock_guard<std::mutex> lock(buffers_mutex_);
        frame_high_water_ = 0;
    }

    void end_frame() override {
        std::string ignored;
        flush(ignored);
    }

    BufferRef alloc(size_t bytes, std::string& error) override { return allocate(bytes, false, false, error); }

    BufferRef alloc_zeroed(size_t bytes, std::string& error) override {
        if (bytes % 4) { error = "Vulkan zero-fill size must be 4-byte aligned"; return {}; }
        BufferRef out = alloc(bytes, error);
        if (!out) return {};
        std::lock_guard<std::mutex> lock(dispatch_mutex_);
        const auto start = diagnostic_start();
        if (!ensure_batch_open_locked(error)) return {};
        if (batch_has_work_) {
            transfer_barrier(batch_cmd_);
        }
        vkCmdFillBuffer(batch_cmd_, out.get()->handle, 0, VkDeviceSize(bytes), 0);
        batch_has_work_ = true;
        stamp_buffer(out.get());
        transfer_timing("fill", bytes, start);
        return out;
    }

    BufferRef upload(const void* data, size_t bytes, std::string& error) override {
        return upload_bytes(data, bytes, false, error);
    }
    BufferRef upload_f32(const double* data, size_t count, std::string& error) override {
        return upload_narrowed(data, count, false, error);
    }
    BufferRef upload_u32(const uint32_t* data, size_t count, std::string& error) override {
        if (count > std::numeric_limits<size_t>::max() / sizeof(uint32_t)) {
            error = "Vulkan upload count overflows byte size"; return {};
        }
        return upload(data, count * sizeof(uint32_t), error);
    }

    BufferRef alloc_persistent(size_t bytes, std::string& error) override {
        return allocate(bytes, true, false, error);
    }
    BufferRef upload_persistent(const void* data, size_t bytes, std::string& error) override {
        return upload_bytes(data, bytes, true, error);
    }
    BufferRef upload_persistent_f32(const double* data, size_t count, std::string& error) override {
        return upload_narrowed(data, count, true, error);
    }
    BufferRef upload_persistent_u32(const uint32_t* data, size_t count, std::string& error) override {
        if (count > std::numeric_limits<size_t>::max() / sizeof(uint32_t)) {
            error = "Vulkan upload count overflows byte size"; return {};
        }
        return upload_persistent(data, count * sizeof(uint32_t), error);
    }
    // File-backed host pages are a Metal-specific optimisation. This Vulkan
    // path preserves ownership with ordinary persistent buffers.
    BufferRef alloc_file_backed(size_t bytes, std::string& error) override {
        return alloc_persistent(bytes, error);
    }
    BufferRef upload_file_backed(const void* data, size_t bytes, std::string& error) override {
        return upload_persistent(data, bytes, error);
    }
    BufferRef borrow(void*, size_t, std::string& error) override {
        error = "Vulkan device-buffer input is not implemented; use spk_open with host pixels";
        return {};
    }

    void retain(Buffer* b) override {
        std::lock_guard<std::mutex> lock(buffers_mutex_);
        if (b) ++b->refs;
    }

    void release(Buffer* b) override {
        if (!b) return;
        std::lock_guard<std::mutex> lock(buffers_mutex_);
        if (b->refs <= 0) { ++audit_.over_releases; return; }
        if (--b->refs > 0) return;

        const bool in_flight = b->last_batch_seq > completed_batch_seq_;
        if (b->persistent) {
            buffers_.erase(std::remove(buffers_.begin(), buffers_.end(), b), buffers_.end());
            if (in_flight) {
                deferred_destroy_.push_back(b);
            } else {
                destroy_buffer(b);
                delete b;
            }
        } else if (in_flight) {
            // Normal deferred reuse: refs == 0 here; pending_held counts only
            // violations where a handle still exists while queued for reuse.
            b->pending = true;
        }
    }

    void* contents(Buffer* b) override { return b ? b->mapped : nullptr; }
    size_t size_bytes(Buffer* b) const override { return b ? b->bytes : 0; }

    bool copy(Buffer* dst, size_t dst_offset, Buffer* src, size_t src_offset,
              size_t bytes, std::string& error) override {
        if (!validate_copy(dst, dst_offset, src, src_offset, bytes, error)) return false;
        if (!bytes || (dst == src && dst_offset == src_offset)) return true;
        std::lock_guard<std::mutex> lock(dispatch_mutex_);
        const auto start = diagnostic_start();
        if (!ensure_batch_open_locked(error)) return false;
        if (batch_has_work_) {
            transfer_barrier(batch_cmd_);
        }
        VkBufferCopy range{VkDeviceSize(src_offset), VkDeviceSize(dst_offset), VkDeviceSize(bytes)};
        vkCmdCopyBuffer(batch_cmd_, src->handle, dst->handle, 1, &range);
        batch_has_work_ = true;
        stamp_buffer(src);
        stamp_buffer(dst);
        transfer_timing("copy", bytes, start);
        return true;
    }

    bool read(Buffer* src, size_t src_offset, void* dst, size_t bytes,
              std::string& error) override {
        if (!validate_read(src, src_offset, dst, bytes, error)) return false;
        if (!bytes) return true;
        std::lock_guard<std::mutex> lock(dispatch_mutex_);
        const auto start = diagnostic_start();
        // Flush any queued compute/transfer commands before host readback.
        if (!flush_locked(error)) return false;

        // Direct mapped buffer (e.g. UMA upload_direct or small direct buffer):
        // invalidate if non-coherent and copy directly without staging.
        if (src->mapped) {
            if (!mapped_range_offset(*src, src_offset, bytes, false, error)) return false;
            std::memcpy(dst, static_cast<const uint8_t*>(src->mapped) + src_offset, bytes);
            transfer_timing("read-direct", bytes, start);
            return true;
        }

        const size_t chunk_cap = std::min(bytes, kMaxStagingBytes);
        if (!ensure_staging(read_staging_, chunk_cap, true, error)) return false;

        uint8_t* dst_bytes = static_cast<uint8_t*>(dst);
        size_t done = 0;
        while (done < bytes) {
            const size_t chunk = std::min(bytes - done, read_staging_.bytes);
            if (!submit_oneshot_locked([&](VkCommandBuffer command) {
                    VkBufferCopy range{VkDeviceSize(src_offset + done), 0, VkDeviceSize(chunk)};
                    vkCmdCopyBuffer(command, src->handle, read_staging_.handle, 1, &range);
                    VkBufferMemoryBarrier barrier{};
                    barrier.sType = VK_STRUCTURE_TYPE_BUFFER_MEMORY_BARRIER;
                    barrier.srcAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
                    barrier.dstAccessMask = VK_ACCESS_HOST_READ_BIT;
                    barrier.srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
                    barrier.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
                    barrier.buffer = read_staging_.handle;
                    barrier.offset = 0;
                    barrier.size = VkDeviceSize(chunk);
                    vkCmdPipelineBarrier(command, VK_PIPELINE_STAGE_TRANSFER_BIT,
                                         VK_PIPELINE_STAGE_HOST_BIT, 0, 0, nullptr, 1, &barrier, 0, nullptr);
                }, "Vulkan host readback", error) ||
                !mapped_range(read_staging_, chunk, false, error)) return false;
            std::memcpy(dst_bytes + done, read_staging_.mapped, chunk);
            done += chunk;
        }
        transfer_timing("read", bytes, start);
        return true;
    }

    bool dispatch(const char* kernel, const std::vector<Arg>& args,
                  size_t n_threads, std::string& error) override {
        if (n_threads == 0) return true;
        // The specialization the double-float kernels are built with depends
        // on whether this device fuses fma; learn it once before the first one.
        if (fused_fma_.load(std::memory_order_acquire) < 0 && kernel &&
            std::strcmp(kernel, "spk_math_probe") != 0) {
            std::call_once(fused_fma_once_, [this]() {
                if (fused_fma_.load(std::memory_order_relaxed) < 0) {
                    std::string detail;
                    if (!check_math_mode(detail)) {
                        fused_fma_.store(1, std::memory_order_release);
                    }
                }
            });
        }
        const KernelSpec* spec = find_kernel(kernel);
        if (!spec) { error = std::string("Vulkan kernel not ported: ") + (kernel ? kernel : "(null)"); return false; }
        if (args.size() != spec->bindings) {
            error = std::string(kernel) + ": wrong argument count";
            return false;
        }
        const size_t groups = (n_threads + spec->workgroup - 1) / spec->workgroup;
        const size_t max_x = properties_.limits.maxComputeWorkGroupCount[0];
        const size_t groups_x = std::min(groups, max_x);
        const size_t groups_y = (groups + groups_x - 1) / groups_x;
        if (groups_y > properties_.limits.maxComputeWorkGroupCount[1]) {
            error = "Vulkan dispatch exceeds maxComputeWorkGroupCount";
            return false;
        }
        const bool trace_dispatch = trace_dispatch_enabled_ && n_threads >= (1u << 20);
        const auto dispatch_started = trace_dispatch ? Clock::now() : Clock::time_point{};
        if (trace_dispatch) {
            size_t largest_arg = 0;
            for (const Arg& arg : args) {
                if (arg.buffer) largest_arg = std::max(largest_arg, size_t(arg.buffer->bytes));
                else largest_arg = std::max(largest_arg, arg.size);
            }
            diagnostic_log(
                "dispatch begin kernel=%s threads=%zu groups=%zu grid=%zux%zu "
                "largest_arg_bytes=%zu",
                kernel, n_threads, groups, groups_x, groups_y, largest_arg);
        }

        const VkDeviceSize range_limit = storage_range_limit_.load(std::memory_order_relaxed);
        const VkDeviceSize ssbo_align_pre = std::max<VkDeviceSize>(
            properties_.limits.minStorageBufferOffsetAlignment, 16);
        size_t planned_inline = 0;
        std::vector<BufferRef> large_inline_buffers;
        std::vector<Buffer*> resolved_buffers(args.size(), nullptr);
        for (size_t i = 0; i < args.size(); ++i) {
            Buffer* b = args[i].buffer;
            if (!b && args[i].bytes && args[i].size) {
                const size_t next_inline = align_up(planned_inline, size_t(ssbo_align_pre)) +
                                           align_up(args[i].size, 4);
                if (args[i].size > kInlineArenaBytes / 2 || next_inline > kInlineArenaBytes / 2) {
                    large_inline_buffers.push_back(upload(args[i].bytes, args[i].size, error));
                    if (!large_inline_buffers.back()) return false;
                    b = large_inline_buffers.back().get();
                } else {
                    planned_inline = next_inline;
                }
            } else if (!b) {
                error = std::string(kernel) + ": empty argument " + std::to_string(i);
                return false;
            }
            if (b && b->bytes > range_limit) {
                error = std::string(kernel) + ": buffer exceeds maxStorageBufferRange";
                return false;
            }
            resolved_buffers[i] = b;
        }

        std::lock_guard<std::mutex> lock(dispatch_mutex_);
        ComputePipeline* pipeline = get_pipeline(*spec, error);
        if (!pipeline) return false;

        // Check if inline arena or descriptor pool capacity requires a flush first.
        const VkDeviceSize ssbo_align = std::max<VkDeviceSize>(
            properties_.limits.minStorageBufferOffsetAlignment, 16);
        size_t needed_inline = 0;
        for (size_t i = 0; i < args.size(); ++i) {
            if (!resolved_buffers[i]) {
                needed_inline = align_up(needed_inline, size_t(ssbo_align)) + align_up(args[i].size, 4);
            }
        }
        if (batch_open_ &&
            (batch_desc_sets_ + 1 > kDescPoolMaxSets ||
             batch_desc_bindings_ + spec->bindings > kDescPoolMaxBindings ||
             (needed_inline > 0 && align_up(inline_arena_used_, size_t(ssbo_align)) + needed_inline > kInlineArenaBytes))) {
            if (!flush_locked(error)) return false;
        }
        if (needed_inline > 0 && !ensure_inline_arena_locked(error)) return false;
        if (!ensure_batch_open_locked(error)) return false;

        VkDescriptorBufferInfo infos[16];
        for (size_t i = 0; i < args.size(); ++i) {
            if (Buffer* b = resolved_buffers[i]) {
                infos[i] = {b->handle, 0, VkDeviceSize(b->bytes)};
            } else {
                const size_t offset = align_up(inline_arena_used_, size_t(ssbo_align));
                std::memcpy(static_cast<uint8_t*>(inline_arena_.mapped) + offset,
                            args[i].bytes, args[i].size);
                inline_arena_used_ = offset + align_up(args[i].size, 4);
                infos[i] = {inline_arena_.handle, VkDeviceSize(offset), VkDeviceSize(args[i].size)};
            }
        }

        VkDescriptorSetAllocateInfo set_alloc{};
        set_alloc.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO;
        set_alloc.descriptorPool = desc_pool_;
        set_alloc.descriptorSetCount = 1;
        set_alloc.pSetLayouts = &pipeline->descriptors;
        VkDescriptorSet set = VK_NULL_HANDLE;
        VkResult result = vkAllocateDescriptorSets(device_, &set_alloc, &set);
        if (result == VK_ERROR_OUT_OF_POOL_MEMORY || result == VK_ERROR_FRAGMENTED_POOL) {
            if (!flush_locked(error)) return false;
            if (needed_inline > 0 && !ensure_inline_arena_locked(error)) return false;
            if (!ensure_batch_open_locked(error)) return false;
            // Re-copy inline arguments at offset 0 after flush cleared inline_arena_used_.
            for (size_t i = 0; i < args.size(); ++i) {
                if (!resolved_buffers[i]) {
                    const size_t offset = align_up(inline_arena_used_, size_t(ssbo_align));
                    std::memcpy(static_cast<uint8_t*>(inline_arena_.mapped) + offset,
                                args[i].bytes, args[i].size);
                    inline_arena_used_ = offset + align_up(args[i].size, 4);
                    infos[i] = {inline_arena_.handle, VkDeviceSize(offset), VkDeviceSize(args[i].size)};
                }
            }
            result = vkAllocateDescriptorSets(device_, &set_alloc, &set);
        }
        if (result != VK_SUCCESS) {
            if (!batch_has_work_) inline_arena_used_ = 0;
            error = vk_error("vkAllocateDescriptorSets", result);
            return false;
        }
        ++batch_desc_sets_;
        batch_desc_bindings_ += spec->bindings;

        VkWriteDescriptorSet writes[16];
        for (uint32_t i = 0; i < args.size(); ++i) {
            writes[i] = {};
            writes[i].sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
            writes[i].dstSet = set;
            writes[i].dstBinding = i;
            writes[i].descriptorCount = 1;
            writes[i].descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
            writes[i].pBufferInfo = &infos[i];
        }
        vkUpdateDescriptorSets(device_, uint32_t(args.size()), writes, 0, nullptr);

        if (!ensure_batch_open_locked(error)) return false;
        if (batch_has_work_) {
            compute_barrier(batch_cmd_);
        }
        vkCmdBindPipeline(batch_cmd_, VK_PIPELINE_BIND_POINT_COMPUTE, pipeline->pipeline);
        vkCmdBindDescriptorSets(batch_cmd_, VK_PIPELINE_BIND_POINT_COMPUTE,
                                pipeline->layout, 0, 1, &set, 0, nullptr);
        vkCmdDispatch(batch_cmd_, uint32_t(groups_x), uint32_t(groups_y), 1);
        batch_has_work_ = true;

        // Mark all referenced buffers as used in the current open batch so
        // releasing them defers reuse/destruction until flush completes.
        {
            std::lock_guard<std::mutex> bl(buffers_mutex_);
            for (Buffer* b : resolved_buffers) {
                if (b) b->last_batch_seq = current_batch_seq_;
            }
        }

        if (trace_dispatch) {
            if (!flush_locked(error)) return false;
            const double elapsed_ms = std::chrono::duration<double, std::milli>(
                Clock::now() - dispatch_started).count();
            const PoolStats pool = pool_stats();
            diagnostic_log(
                "dispatch end kernel=%s ok=1 elapsed_ms=%.3f "
                "pool_live_bytes=%zu pool_pending_bytes=%zu pool_free_bytes=%zu pool_total_bytes=%zu "
                "live_buffers=%zu free_buffers=%zu",
                kernel, elapsed_ms, pool.live_bytes, pool.pending_bytes, pool.free_bytes,
                pool.total_bytes, pool.live_buffers, pool.free_buffers);
        }
        return true;
    }

    bool flush(std::string& error) override {
        std::lock_guard<std::mutex> lock(dispatch_mutex_);
        return flush_locked(error);
    }

    void* texture(Buffer* buffer, uint32_t width, uint32_t height,
                  uint32_t row_stride_px, std::string& error) override {
        if (!buffer || width == 0 || height == 0 || row_stride_px < width) {
            error = "invalid Vulkan result buffer";
            return nullptr;
        }
        const size_t px_bytes = 4u * sizeof(uint16_t);
        if (size_t(row_stride_px) > std::numeric_limits<size_t>::max() / px_bytes / height) {
            error = "invalid Vulkan result buffer";
            return nullptr;
        }
        const size_t expected_bytes = size_t(row_stride_px) * height * px_bytes;
        if (buffer->bytes < expected_bytes) {
            error = "invalid Vulkan result buffer";
            return nullptr;
        }
        // A headless result is a separate CPU-owned RGBA16 copy. It remains
        // valid after the engine and VkDevice are destroyed, just as a Metal
        // texture keeps its own result alive after the render's buffers go.
        void* pixels = std::malloc(expected_bytes);
        if (!pixels) { error = "cannot allocate Vulkan result pixels"; return nullptr; }
        if (!read(buffer, 0, pixels, expected_bytes, error)) {
            std::free(pixels);
            return nullptr;
        }
        return pixels;
    }
    void release_texture(void* pixels) override { std::free(pixels); }
    uint32_t texture_row_alignment_px() const override { return 1; }
    uint32_t max_texture_dimension_2d() const override {
        return properties_.limits.maxImageDimension2D;
    }
    size_t max_storage_buffer_range() const override { return size_t(storage_range_limit_); }
    size_t heap_device_local_bytes() const override {
        size_t total = 0;
        for (uint32_t i = 0; i < memory_properties_.memoryHeapCount; ++i) {
            const VkMemoryHeap& heap = memory_properties_.memoryHeaps[i];
            if (heap.flags & VK_MEMORY_HEAP_DEVICE_LOCAL_BIT) total += size_t(heap.size);
        }
        return total;
    }
    size_t heap_host_visible_bytes() const override {
        size_t total = 0;
        for (uint32_t i = 0; i < memory_properties_.memoryHeapCount; ++i) {
            const VkMemoryHeap& heap = memory_properties_.memoryHeaps[i];
            if (!(heap.flags & VK_MEMORY_HEAP_DEVICE_LOCAL_BIT)) total += size_t(heap.size);
        }
        return total;
    }

    PoolStats pool_stats() const override {
        std::lock_guard<std::mutex> lock(buffers_mutex_);
        PoolStats out;
        out.audit = audit_;
        out.frame_high_water_bytes = frame_high_water_;
        for (const Buffer* b : buffers_) {
            if (b->persistent) {
                out.persistent_bytes += b->bytes;
                ++out.persistent_buffers;
            } else {
                out.total_bytes += b->bytes;
                ++out.buffers;
                if (b->refs) {
                    out.live_bytes += b->bytes;
                    ++out.live_buffers;
                } else if (b->pending) {
                    out.pending_bytes += b->bytes;
                    ++out.pending_buffers;
                } else {
                    out.free_bytes += b->bytes;
                    ++out.free_buffers;
                }
            }
        }
        return out;
    }

    size_t trim_pool(size_t keep_bytes) override {
        std::lock_guard<std::mutex> dlock(dispatch_mutex_);
        if (keep_bytes == 0) {
            std::string ignored;
            flush_locked(ignored);
            destroy_buffer(&upload_staging_);
            destroy_buffer(&read_staging_);
        }
        std::lock_guard<std::mutex> lock(buffers_mutex_);
        size_t total = 0, freed = 0;
        for (const Buffer* b : buffers_) if (!b->persistent) total += b->bytes;
        std::vector<Buffer*> free_list;
        for (Buffer* b : buffers_) {
            if (!b->persistent && b->refs == 0 && !b->pending) free_list.push_back(b);
        }
        std::sort(free_list.begin(), free_list.end(), [](Buffer* a, Buffer* b) { return a->bytes > b->bytes; });
        for (Buffer* b : free_list) {
            if (total <= keep_bytes) break;
            total -= b->bytes;
            freed += b->bytes;
            buffers_.erase(std::remove(buffers_.begin(), buffers_.end(), b), buffers_.end());
            destroy_buffer(b);
            delete b;
        }
        return freed;
    }

    bool take_critical_pressure() override { return false; }

private:
    using Clock = std::chrono::steady_clock;

    static size_t align_up(size_t value, size_t alignment) {
        if (alignment <= 1) return value;
        return (value + alignment - 1) & ~(alignment - 1);
    }

    Clock::time_point diagnostic_start() const {
        return transfer_timings_ ? Clock::now() : Clock::time_point{};
    }

    void transfer_timing(const char* operation, size_t bytes, Clock::time_point start) const {
        if (!transfer_timings_) return;
        const double ms = std::chrono::duration<double, std::milli>(Clock::now() - start).count();
        std::fprintf(stderr,
            "{\"vulkan_transfer\":\"%s\",\"bytes\":%zu,\"elapsed_ms\":%.6f,"
            "\"upload_staging_bytes\":%llu,\"read_staging_bytes\":%llu}\n",
            operation, bytes, ms,
            static_cast<unsigned long long>(upload_staging_.allocation_bytes),
            static_cast<unsigned long long>(read_staging_.allocation_bytes));
    }

    void stamp_buffer(Buffer* b) {
        if (!b) return;
        std::lock_guard<std::mutex> bl(buffers_mutex_);
        b->last_batch_seq = current_batch_seq_;
    }

    // Caller holds dispatch_mutex_.
    bool ensure_batch_open_locked(std::string& error) {
        if (batch_open_) return true;
        VkResult result = vkResetCommandBuffer(batch_cmd_, 0);
        if (result != VK_SUCCESS) { error = vk_error("vkResetCommandBuffer", result); return false; }
        VkCommandBufferBeginInfo begin{};
        begin.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
        begin.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
        result = vkBeginCommandBuffer(batch_cmd_, &begin);
        if (result != VK_SUCCESS) { error = vk_error("vkBeginCommandBuffer", result); return false; }
        batch_open_ = true;
        batch_has_work_ = false;
        return true;
    }

    // Caller holds dispatch_mutex_.
    bool flush_locked(std::string& error) {
        if (!batch_open_) return true;
        if (inline_arena_used_ > 0 && inline_arena_.handle) {
            if (!mapped_range(inline_arena_, inline_arena_used_, true, error)) {
                vkEndCommandBuffer(batch_cmd_);
                batch_open_ = false;
                batch_has_work_ = false;
                inline_arena_used_ = 0;
                if (desc_pool_) {
                    vkResetDescriptorPool(device_, desc_pool_, 0);
                    batch_desc_sets_ = 0;
                    batch_desc_bindings_ = 0;
                }
                std::vector<Buffer*> to_destroy;
                {
                    std::lock_guard<std::mutex> bl(buffers_mutex_);
                    for (Buffer* b : buffers_) b->pending = false;
                    to_destroy.swap(deferred_destroy_);
                }
                for (Buffer* b : to_destroy) {
                    destroy_buffer(b);
                    delete b;
                }
                return false;
            }
        }
        if (batch_has_work_) {
            VkMemoryBarrier end_vis{};
            end_vis.sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER;
            end_vis.srcAccessMask = VK_ACCESS_SHADER_WRITE_BIT | VK_ACCESS_TRANSFER_WRITE_BIT;
            end_vis.dstAccessMask = VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT |
                                    VK_ACCESS_TRANSFER_READ_BIT | VK_ACCESS_TRANSFER_WRITE_BIT |
                                    VK_ACCESS_HOST_READ_BIT;
            vkCmdPipelineBarrier(batch_cmd_,
                                 VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_TRANSFER_BIT,
                                 VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_TRANSFER_BIT |
                                     VK_PIPELINE_STAGE_HOST_BIT,
                                 0, 1, &end_vis, 0, nullptr, 0, nullptr);
        }
        bool submitted = false;
        VkResult result = vkEndCommandBuffer(batch_cmd_);
        if (result == VK_SUCCESS) {
            result = vkResetFences(device_, 1, &batch_fence_);
        }
        if (result == VK_SUCCESS) {
            VkSubmitInfo submit{};
            submit.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
            submit.commandBufferCount = 1;
            submit.pCommandBuffers = &batch_cmd_;
            result = vkQueueSubmit(queue_, 1, &submit, batch_fence_);
            submitted = (result == VK_SUCCESS);
        }
        if (result == VK_SUCCESS) {
            result = vkWaitForFences(device_, 1, &batch_fence_, VK_TRUE, UINT64_MAX);
            if (result != VK_SUCCESS && result != VK_ERROR_DEVICE_LOST && submitted) {
                // Ensure the GPU finishes touching submitted buffers/descriptors
                // before we reset the pool or destroy deferred buffers.
                vkQueueWaitIdle(queue_);
            }
        }
        batch_open_ = false;
        batch_has_work_ = false;
        inline_arena_used_ = 0;
        if (desc_pool_) {
            vkResetDescriptorPool(device_, desc_pool_, 0);
            batch_desc_sets_ = 0;
            batch_desc_bindings_ = 0;
        }

        // Reclaim pending pooled buffers and deferred persistent destructions.
        std::vector<Buffer*> to_destroy;
        {
            std::lock_guard<std::mutex> bl(buffers_mutex_);
            completed_batch_seq_ = current_batch_seq_;
            ++current_batch_seq_;
            for (Buffer* b : buffers_) b->pending = false;
            to_destroy.swap(deferred_destroy_);
        }
        for (Buffer* b : to_destroy) {
            destroy_buffer(b);
            delete b;
        }
        if (result != VK_SUCCESS) {
            error = vk_error("Vulkan batch flush", result);
            return false;
        }
        return true;
    }

    // Caller holds dispatch_mutex_ and batch_open_ is false.
    template <typename Record>
    bool submit_oneshot_locked(Record&& record, const char* operation, std::string& error) {
        VkResult result = vkResetCommandBuffer(batch_cmd_, 0);
        if (result == VK_SUCCESS) {
            VkCommandBufferBeginInfo begin{};
            begin.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
            begin.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
            result = vkBeginCommandBuffer(batch_cmd_, &begin);
        }
        if (result == VK_SUCCESS) {
            record(batch_cmd_);
            result = vkEndCommandBuffer(batch_cmd_);
        }
        if (result == VK_SUCCESS) result = vkResetFences(device_, 1, &batch_fence_);
        if (result == VK_SUCCESS) {
            VkSubmitInfo submit{};
            submit.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
            submit.commandBufferCount = 1;
            submit.pCommandBuffers = &batch_cmd_;
            result = vkQueueSubmit(queue_, 1, &submit, batch_fence_);
        }
        if (result == VK_SUCCESS) {
            result = vkWaitForFences(device_, 1, &batch_fence_, VK_TRUE, UINT64_MAX);
        }
        if (result != VK_SUCCESS) { error = vk_error(operation, result); return false; }
        return true;
    }

    static void compute_barrier(VkCommandBuffer command) {
        VkMemoryBarrier barrier{};
        barrier.sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER;
        barrier.srcAccessMask = VK_ACCESS_SHADER_WRITE_BIT | VK_ACCESS_TRANSFER_WRITE_BIT;
        barrier.dstAccessMask = VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT;
        vkCmdPipelineBarrier(command,
                             VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_TRANSFER_BIT,
                             VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
                             0, 1, &barrier, 0, nullptr, 0, nullptr);
    }

    static void transfer_barrier(VkCommandBuffer command) {
        VkMemoryBarrier barrier{};
        barrier.sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER;
        barrier.srcAccessMask = VK_ACCESS_SHADER_WRITE_BIT | VK_ACCESS_TRANSFER_WRITE_BIT;
        barrier.dstAccessMask = VK_ACCESS_TRANSFER_READ_BIT | VK_ACCESS_TRANSFER_WRITE_BIT;
        vkCmdPipelineBarrier(command,
                             VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_TRANSFER_BIT,
                             VK_PIPELINE_STAGE_TRANSFER_BIT,
                             0, 1, &barrier, 0, nullptr, 0, nullptr);
    }

    bool ensure_inline_arena_locked(std::string& error) {
        if (inline_arena_.handle) return true;
        inline_arena_.bytes = kInlineArenaBytes;
        return create_buffer(inline_arena_, error, /*staging=*/true, /*readback=*/false,
                             /*storage_host=*/true);
    }

    bool ensure_staging(Buffer& staging, size_t bytes, bool readback, std::string& error) {
        if (staging.handle && staging.bytes >= bytes) return true;
        // Destroy old staging before allocating replacement to avoid 2x memory peak.
        destroy_buffer(&staging);
        Buffer replacement;
        replacement.bytes = bytes;
        if (!create_buffer(replacement, error, true, readback)) return false;
        staging = replacement;
        return true;
    }

    bool mapped_range(const Buffer& staging, size_t bytes, bool flush_op, std::string& error) {
        return mapped_range_offset(staging, 0, bytes, flush_op, error);
    }

    bool mapped_range_offset(const Buffer& buf, size_t offset, size_t bytes, bool flush_op,
                             std::string& error) {
        if (buf.memory_flags & VK_MEMORY_PROPERTY_HOST_COHERENT_BIT) return true;
        const VkDeviceSize atom = std::max<VkDeviceSize>(properties_.limits.nonCoherentAtomSize, 1);
        const VkDeviceSize aligned_offset = (VkDeviceSize(offset) / atom) * atom;
        const VkDeviceSize end = VkDeviceSize(offset) + VkDeviceSize(bytes);
        VkDeviceSize aligned_end = ((end + atom - 1) / atom) * atom;
        if (aligned_end > buf.allocation_bytes) aligned_end = buf.allocation_bytes;
        VkMappedMemoryRange range{};
        range.sType = VK_STRUCTURE_TYPE_MAPPED_MEMORY_RANGE;
        range.memory = buf.memory;
        range.offset = aligned_offset;
        range.size = aligned_end - aligned_offset;
        const VkResult result = flush_op ? vkFlushMappedMemoryRanges(device_, 1, &range)
                                         : vkInvalidateMappedMemoryRanges(device_, 1, &range);
        if (result != VK_SUCCESS) {
            error = vk_error(flush_op ? "vkFlushMappedMemoryRanges" : "vkInvalidateMappedMemoryRanges", result);
            return false;
        }
        return true;
    }

    BufferRef upload_bytes(const void* data, size_t bytes, bool persistent, std::string& error) {
        if (!data) { error = "Vulkan upload data is null"; return {}; }
        return upload_data(data, nullptr, bytes, persistent, error);
    }

    BufferRef upload_narrowed(const double* data, size_t count, bool persistent, std::string& error) {
        if (!data) { error = "Vulkan f32 upload data is null"; return {}; }
        if (count > std::numeric_limits<size_t>::max() / sizeof(float)) {
            error = "Vulkan upload count overflows byte size"; return {};
        }
        return upload_data(nullptr, data, count * sizeof(float), persistent, error);
    }

    static void copy_source_bytes(void* dst, const void* raw, const double* narrow,
                                  size_t byte_offset, size_t bytes) {
        if (narrow) {
            float* out_f = static_cast<float*>(dst);
            const double* src_d = narrow + (byte_offset / sizeof(float));
            const size_t count = bytes / sizeof(float);
            for (size_t i = 0; i < count; ++i) out_f[i] = float(src_d[i]);
        } else {
            std::memcpy(dst, static_cast<const uint8_t*>(raw) + byte_offset, bytes);
        }
    }

    BufferRef upload_data(const void* raw, const double* narrow, size_t bytes,
                          bool persistent, std::string& error) {
        if (bytes % 4) { error = "Vulkan upload size must be 4-byte aligned"; return {}; }
        const auto start = diagnostic_start();

        // Large direct upload on UMA (e.g. 24-42 MP source frame): avoids
        // allocating a second full-frame staging copy.
        if (bytes >= kDirectUploadBytes && direct_memory_type_ != UINT32_MAX) {
            BufferRef direct = upload_direct(raw, narrow, bytes, persistent, error);
            if (direct) { transfer_timing("upload-direct", bytes, start); return direct; }
            error.clear();
        }

        // Small uploads on UMA: allocate/reuse a small direct-mapped buffer and
        // memcpy straight in with zero staging copy and zero GPU command.
        const bool want_small_direct = (bytes <= kSmallDirectUploadBytes && direct_memory_type_ != UINT32_MAX);
        BufferRef out = allocate(bytes, persistent, want_small_direct, error);
        if (!out) return {};
        if (out.get()->mapped) {
            copy_source_bytes(out.get()->mapped, raw, narrow, 0, bytes);
            if (!mapped_range(*out.get(), bytes, true, error)) return {};
            transfer_timing("upload-small-direct", bytes, start);
            return out;
        }

        std::lock_guard<std::mutex> lock(dispatch_mutex_);
        // Discrete GPU fast path: small/medium uploads stream through the
        // inline arena right into the active command buffer (zero flush!).
        if (bytes <= kInlineArenaBytes / 4) {
            if (!ensure_inline_arena_locked(error)) return {};
            if (batch_open_ && align_up(inline_arena_used_, 16) + bytes > kInlineArenaBytes) {
                if (!flush_locked(error)) return {};
            }
            if (!ensure_batch_open_locked(error)) return {};
            const size_t offset = align_up(inline_arena_used_, 16);
            copy_source_bytes(static_cast<uint8_t*>(inline_arena_.mapped) + offset, raw, narrow, 0, bytes);
            inline_arena_used_ = offset + bytes;
            if (batch_has_work_) transfer_barrier(batch_cmd_);
            VkBufferCopy range{VkDeviceSize(offset), 0, VkDeviceSize(bytes)};
            vkCmdCopyBuffer(batch_cmd_, inline_arena_.handle, out.get()->handle, 1, &range);
            batch_has_work_ = true;
            stamp_buffer(out.get());
            transfer_timing("upload-batched", bytes, start);
            return out;
        }

        // Large staged upload (discrete GPU or UMA fallback): flush open batch,
        // then stream through a bounded 16 MiB staging buffer.
        if (!flush_locked(error)) return {};
        const size_t chunk_cap = std::min(bytes, kMaxStagingBytes);
        if (!ensure_staging(upload_staging_, chunk_cap, false, error)) return {};
        size_t done = 0;
        while (done < bytes) {
            const size_t chunk = std::min(bytes - done, upload_staging_.bytes);
            copy_source_bytes(upload_staging_.mapped, raw, narrow, done, chunk);
            if (!mapped_range(upload_staging_, chunk, true, error)) return {};
            if (!submit_oneshot_locked([&](VkCommandBuffer command) {
                    VkBufferMemoryBarrier host{};
                    host.sType = VK_STRUCTURE_TYPE_BUFFER_MEMORY_BARRIER;
                    host.srcAccessMask = VK_ACCESS_HOST_WRITE_BIT;
                    host.dstAccessMask = VK_ACCESS_TRANSFER_READ_BIT;
                    host.srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
                    host.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
                    host.buffer = upload_staging_.handle;
                    host.offset = 0;
                    host.size = VkDeviceSize(chunk);
                    vkCmdPipelineBarrier(command, VK_PIPELINE_STAGE_HOST_BIT,
                                         VK_PIPELINE_STAGE_TRANSFER_BIT, 0, 0, nullptr, 1, &host, 0, nullptr);
                    VkBufferCopy range{0, VkDeviceSize(done), VkDeviceSize(chunk)};
                    vkCmdCopyBuffer(command, upload_staging_.handle, out.get()->handle, 1, &range);
                    VkBufferMemoryBarrier vis{};
                    vis.sType = VK_STRUCTURE_TYPE_BUFFER_MEMORY_BARRIER;
                    vis.srcAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
                    vis.dstAccessMask = VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_TRANSFER_READ_BIT |
                                        VK_ACCESS_HOST_READ_BIT;
                    vis.srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
                    vis.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
                    vis.buffer = out.get()->handle;
                    vis.offset = VkDeviceSize(done);
                    vis.size = VkDeviceSize(chunk);
                    vkCmdPipelineBarrier(command, VK_PIPELINE_STAGE_TRANSFER_BIT,
                                         VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT |
                                             VK_PIPELINE_STAGE_TRANSFER_BIT |
                                             VK_PIPELINE_STAGE_HOST_BIT,
                                         0, 0, nullptr, 1, &vis, 0, nullptr);
                }, "Vulkan upload", error)) return {};
            done += chunk;
        }
        transfer_timing("upload", bytes, start);
        return out;
    }

    // One allocation, one memcpy: reuse pooled direct-mapped buffers when
    // available so large UMA uploads do not accumulate unpooled memory.
    BufferRef upload_direct(const void* raw, const double* narrow, size_t bytes,
                            bool persistent, std::string& error) {
        BufferRef buf = allocate(bytes, persistent, /*want_direct=*/true, error);
        if (!buf || !buf.get()->mapped) {
            if (error.empty()) error = "upload_direct: direct buffer unavailable";
            return {};
        }
        copy_source_bytes(buf.get()->mapped, raw, narrow, 0, bytes);
        if (!mapped_range(*buf.get(), bytes, true, error)) return {};
        return buf;
    }

    BufferRef allocate(size_t bytes, bool persistent, bool want_direct, std::string& error) {
        if (bytes == 0 || bytes > std::numeric_limits<VkDeviceSize>::max()) {
            error = "invalid Vulkan buffer size";
            return {};
        }
        // Cap reuse ratio so a 12-byte constant never hijacks a 504 MiB full-frame plane,
        // and never hand an oversized buffer (> range limit or > 192 MiB Adreno safety cap)
        // to a request that fits safely below those limits.
        const size_t range_limit = size_t(storage_range_limit_.load(std::memory_order_relaxed));
        const size_t safe_cap = range_limit > 0
            ? std::min<size_t>(192u << 20, range_limit)
            : (192u << 20);
        size_t max_reuse = std::max<size_t>(
            bytes <= (std::numeric_limits<size_t>::max() / 2) ? bytes * 2 : bytes,
            size_t(65536u));
        if (bytes <= safe_cap) max_reuse = std::min(max_reuse, safe_cap);
        else if (range_limit > 0 && bytes <= range_limit) max_reuse = std::min(max_reuse, range_limit);

        auto try_reuse_locked = [&]() -> Buffer* {
            Buffer* best = nullptr;
            for (Buffer* b : buffers_) {
                if (b->persistent || b->refs != 0 || b->pending) continue;
                if (b->bytes < bytes || b->bytes > max_reuse) continue;
                if (want_direct != (b->mapped != nullptr)) continue;
                if (!best || b->bytes < best->bytes) best = b;
            }
            if (best) {
                best->refs = 1;
                ++audit_.reuses;
                audit_.reuse_bytes_requested += bytes;
                audit_.reuse_bytes_taken += best->bytes;
                if (best->bytes > audit_.reuse_max_taken) {
                    audit_.reuse_max_taken = best->bytes;
                    audit_.reuse_max_taken_for_request = bytes;
                }
                update_high_water();
            }
            return best;
        };

        if (!persistent) {
            bool should_flush = false;
            {
                std::lock_guard<std::mutex> lock(buffers_mutex_);
                if (Buffer* reused = try_reuse_locked()) {
                    return BufferRef(this, reused);
                }
                // Check if flushing pending buffers would let us reuse an existing
                // plane instead of allocating another large buffer.
                size_t pending_bytes = 0;
                bool has_matching_pending = false;
                for (const Buffer* b : buffers_) {
                    if (b->persistent || b->refs != 0 || !b->pending) continue;
                    pending_bytes += b->bytes;
                    if (b->bytes >= bytes && b->bytes <= max_reuse &&
                        (want_direct == (b->mapped != nullptr))) {
                        has_matching_pending = true;
                    }
                }
                if (has_matching_pending &&
                    (bytes >= kLargePlaneFlushBytes || pending_bytes + bytes >= kPendingAutoFlushBytes)) {
                    should_flush = true;
                }
            }
            if (should_flush) {
                if (!flush(error)) return {};
                std::lock_guard<std::mutex> lock(buffers_mutex_);
                if (Buffer* reused = try_reuse_locked()) {
                    return BufferRef(this, reused);
                }
            }
        }

        auto b = std::make_unique<Buffer>();
        b->bytes = bytes;
        b->persistent = persistent;
        if (want_direct && direct_memory_type_ != UINT32_MAX) {
            if (!create_direct_buffer(*b, error)) {
                error.clear();
                b->bytes = bytes;
                b->persistent = persistent;
                if (!create_buffer(*b, error)) return {};
            }
        } else {
            if (!create_buffer(*b, error)) return {};
        }
        std::lock_guard<std::mutex> lock(buffers_mutex_);
        Buffer* raw = b.release();
        buffers_.push_back(raw);
        if (persistent) ++audit_.persistent_allocations;
        else ++audit_.allocations;
        update_high_water();
        return BufferRef(this, raw);
    }

    void update_high_water() {
        size_t live = 0;
        for (const Buffer* b : buffers_) if (!b->persistent && b->refs) live += b->bytes;
        frame_high_water_ = std::max(frame_high_water_, live);
    }

    bool create_direct_buffer(Buffer& b, std::string& error) {
        if (b.bytes == 0) { error = "Vulkan direct buffer size is zero"; return false; }
        VkBufferCreateInfo create{};
        create.sType = VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO;
        create.size = VkDeviceSize(b.bytes);
        create.usage = VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_SRC_BIT |
                       VK_BUFFER_USAGE_TRANSFER_DST_BIT;
        create.sharingMode = VK_SHARING_MODE_EXCLUSIVE;
        VkResult result = vkCreateBuffer(device_, &create, nullptr, &b.handle);
        if (result != VK_SUCCESS) { error = vk_error("vkCreateBuffer", result); return false; }
        VkMemoryRequirements requirements{};
        vkGetBufferMemoryRequirements(device_, b.handle, &requirements);
        if (!(requirements.memoryTypeBits & (1u << direct_memory_type_))) {
            destroy_buffer(&b);
            error = "direct memory type refuses this buffer";
            return false;
        }
        VkMemoryAllocateInfo allocate_info{};
        allocate_info.sType = VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO;
        allocate_info.allocationSize = requirements.size;
        allocate_info.memoryTypeIndex = direct_memory_type_;
        b.memory_type = direct_memory_type_;
        b.memory_flags = memory_properties_.memoryTypes[direct_memory_type_].propertyFlags;
        b.allocation_bytes = requirements.size;
        result = vkAllocateMemory(device_, &allocate_info, nullptr, &b.memory);
        if (result == VK_SUCCESS) result = vkBindBufferMemory(device_, b.handle, b.memory, 0);
        if (result == VK_SUCCESS) result = vkMapMemory(device_, b.memory, 0, VK_WHOLE_SIZE, 0, &b.mapped);
        if (result != VK_SUCCESS || !b.mapped) {
            error = vk_error("Vulkan direct buffer memory", result);
            destroy_buffer(&b);
            return false;
        }
        return true;
    }

    bool create_buffer(Buffer& b, std::string& error, bool staging = false, bool readback = false,
                       bool storage_host = false) {
        if (b.bytes == 0) { error = "Vulkan buffer size is zero"; return false; }
        VkBufferCreateInfo create{};
        create.sType = VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO;
        create.size = VkDeviceSize(b.bytes);
        if (storage_host) {
            create.usage = VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_SRC_BIT;
        } else if (staging) {
            create.usage = readback ? VK_BUFFER_USAGE_TRANSFER_DST_BIT : VK_BUFFER_USAGE_TRANSFER_SRC_BIT;
        } else {
            create.usage = VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_SRC_BIT |
                           VK_BUFFER_USAGE_TRANSFER_DST_BIT;
        }
        create.sharingMode = VK_SHARING_MODE_EXCLUSIVE;
        VkResult result = vkCreateBuffer(device_, &create, nullptr, &b.handle);
        if (result != VK_SUCCESS) { error = vk_error("vkCreateBuffer", result); return false; }
        VkMemoryRequirements requirements{};
        vkGetBufferMemoryRequirements(device_, b.handle, &requirements);
        uint32_t memory_index = UINT32_MAX;
        int best_score = -1;
        for (uint32_t i = 0; i < memory_properties_.memoryTypeCount; ++i) {
            const auto flags = memory_properties_.memoryTypes[i].propertyFlags;
            const auto required = (staging || storage_host)
                                      ? VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT
                                      : VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT;
            if (!(requirements.memoryTypeBits & (1u << i)) || !(flags & required)) continue;
            int score = 0;
            if (storage_host) {
                if (flags & VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT) score += 8;
                if (flags & VK_MEMORY_PROPERTY_HOST_COHERENT_BIT) score += 4;
            } else if (staging) {
                if (readback && (flags & VK_MEMORY_PROPERTY_HOST_CACHED_BIT)) score += 8;
                if (flags & VK_MEMORY_PROPERTY_HOST_COHERENT_BIT) score += 4;
                if (!(flags & VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT)) score += 2;
            } else if (!(flags & VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT)) {
                score += 1;
            }
            if (score > best_score) {
                memory_index = i;
                best_score = score;
            }
        }
        if (memory_index == UINT32_MAX) {
            error = (staging || storage_host)
                        ? "no host-visible Vulkan staging memory type"
                        : "no device-local Vulkan compute memory type";
            destroy_buffer(&b);
            return false;
        }
        VkMemoryAllocateInfo allocate_info{};
        allocate_info.sType = VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO;
        allocate_info.allocationSize = requirements.size;
        allocate_info.memoryTypeIndex = memory_index;
        b.memory_type = memory_index;
        b.memory_flags = memory_properties_.memoryTypes[memory_index].propertyFlags;
        b.allocation_bytes = requirements.size;
        result = vkAllocateMemory(device_, &allocate_info, nullptr, &b.memory);
        if (result == VK_SUCCESS) result = vkBindBufferMemory(device_, b.handle, b.memory, 0);
        if (result == VK_SUCCESS && (staging || storage_host))
            result = vkMapMemory(device_, b.memory, 0, VK_WHOLE_SIZE, 0, &b.mapped);
        if (result != VK_SUCCESS) {
            error = vk_error("Vulkan buffer memory", result);
            destroy_buffer(&b);
            return false;
        }
        if (transfer_timings_) {
            std::fprintf(stderr,
                "{\"vulkan_allocation\":\"%s\",\"bytes\":%zu,\"allocation_bytes\":%llu,"
                "\"memory_type\":%u,\"memory_flags\":%u,\"heap\":%u}\n",
                storage_host ? "inline_arena"
                             : (staging ? (readback ? "read_staging" : "upload_staging") : "compute"),
                b.bytes, static_cast<unsigned long long>(b.allocation_bytes), b.memory_type,
                uint32_t(b.memory_flags), memory_properties_.memoryTypes[memory_index].heapIndex);
        }
        return true;
    }

    void destroy_buffer(Buffer* b) {
        if (b->mapped) vkUnmapMemory(device_, b->memory);
        if (b->handle) vkDestroyBuffer(device_, b->handle, nullptr);
        if (b->memory) vkFreeMemory(device_, b->memory, nullptr);
        b->mapped = nullptr;
        b->handle = VK_NULL_HANDLE;
        b->memory = VK_NULL_HANDLE;
        b->bytes = 0;
        b->allocation_bytes = 0;
        b->memory_type = UINT32_MAX;
        b->memory_flags = 0;
    }

    std::string pipeline_cache_path() const {
        return shader_dir_ + "/pipeline_cache.bin";
    }

    void load_pipeline_cache() {
        std::vector<uint8_t> data;
        {
            std::ifstream in(file_path(pipeline_cache_path()), std::ios::binary | std::ios::ate);
            if (in) {
                const std::streamsize sz = in.tellg();
                if (sz > 0 && sz <= (16 << 20)) {
                    data.resize(size_t(sz));
                    in.seekg(0);
                    if (!in.read(reinterpret_cast<char*>(data.data()), sz)) data.clear();
                }
            }
        }
        VkPipelineCacheCreateInfo info{};
        info.sType = VK_STRUCTURE_TYPE_PIPELINE_CACHE_CREATE_INFO;
        info.initialDataSize = data.size();
        info.pInitialData = data.empty() ? nullptr : data.data();
        if (vkCreatePipelineCache(device_, &info, nullptr, &pipeline_cache_) != VK_SUCCESS) {
            info.initialDataSize = 0;
            info.pInitialData = nullptr;
            vkCreatePipelineCache(device_, &info, nullptr, &pipeline_cache_);
        }
    }

    void save_pipeline_cache() {
        if (!pipeline_cache_ || !pipeline_cache_dirty_) return;
        size_t size = 0;
        if (vkGetPipelineCacheData(device_, pipeline_cache_, &size, nullptr) != VK_SUCCESS ||
            size == 0 || size > (16 << 20)) {
            return;
        }
        std::vector<uint8_t> data(size);
        if (vkGetPipelineCacheData(device_, pipeline_cache_, &size, data.data()) != VK_SUCCESS ||
            size == 0) {
            return;
        }
        std::ofstream out(file_path(pipeline_cache_path()), std::ios::binary | std::ios::trunc);
        if (out) out.write(reinterpret_cast<const char*>(data.data()), std::streamsize(size));
    }

    ComputePipeline* get_pipeline(const KernelSpec& spec, std::string& error) {
        auto found = pipelines_.find(spec.name);
        if (found != pipelines_.end()) return &found->second;
        const std::string path = shader_dir_ + "/" + spec.name + ".spv";
        std::ifstream in(file_path(path), std::ios::binary | std::ios::ate);
        if (!in) { error = "cannot open Vulkan shader " + path; return nullptr; }
        const std::streamsize size = in.tellg();
        if (size <= 0 || size % 4) { error = "invalid SPIR-V file " + path; return nullptr; }
        std::vector<uint32_t> code(size_t(size) / 4);
        in.seekg(0);
        if (!in.read(reinterpret_cast<char*>(code.data()), size)) {
            error = "cannot read Vulkan shader " + path;
            return nullptr;
        }
        VkShaderModuleCreateInfo shader_create{};
        shader_create.sType = VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO;
        shader_create.codeSize = size_t(size);
        shader_create.pCode = code.data();
        VkShaderModule shader = VK_NULL_HANDLE;
        VkResult result = vkCreateShaderModule(device_, &shader_create, nullptr, &shader);
        if (result != VK_SUCCESS) { error = vk_error("vkCreateShaderModule", result); return nullptr; }

        ComputePipeline p;
        std::vector<VkDescriptorSetLayoutBinding> bindings(spec.bindings);
        for (uint32_t i = 0; i < spec.bindings; ++i) {
            bindings[i].binding = i;
            bindings[i].descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
            bindings[i].descriptorCount = 1;
            bindings[i].stageFlags = VK_SHADER_STAGE_COMPUTE_BIT;
        }
        VkDescriptorSetLayoutCreateInfo desc_create{};
        desc_create.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO;
        desc_create.bindingCount = spec.bindings;
        desc_create.pBindings = bindings.data();
        result = vkCreateDescriptorSetLayout(device_, &desc_create, nullptr, &p.descriptors);
        if (result == VK_SUCCESS) {
            VkPipelineLayoutCreateInfo layout_create{};
            layout_create.sType = VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO;
            layout_create.setLayoutCount = 1;
            layout_create.pSetLayouts = &p.descriptors;
            result = vkCreatePipelineLayout(device_, &layout_create, nullptr, &p.layout);
        }
        if (result == VK_SUCCESS) {
            VkPipelineShaderStageCreateInfo stage{};
            stage.sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO;
            stage.stage = VK_SHADER_STAGE_COMPUTE_BIT;
            stage.module = shader;
            stage.pName = "main";
            // constant_id 0: SPK_FUSED_FMA. Kernels that do not declare it
            // ignore the entry (Vulkan spec, VkSpecializationMapEntry).
            const VkBool32 fused = fused_fma_.load(std::memory_order_acquire) != 0;
            const VkSpecializationMapEntry entry{0, 0, sizeof(VkBool32)};
            VkSpecializationInfo special{1, &entry, sizeof fused, &fused};
            stage.pSpecializationInfo = &special;
            VkComputePipelineCreateInfo pipeline_create{};
            pipeline_create.sType = VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO;
            pipeline_create.stage = stage;
            pipeline_create.layout = p.layout;
            result = vkCreateComputePipelines(device_, pipeline_cache_, 1, &pipeline_create,
                                              nullptr, &p.pipeline);
            if (result == VK_SUCCESS) pipeline_cache_dirty_ = true;
        }
        vkDestroyShaderModule(device_, shader, nullptr);
        if (result != VK_SUCCESS) {
            error = vk_error("Vulkan compute pipeline", result);
            if (p.pipeline) vkDestroyPipeline(device_, p.pipeline, nullptr);
            if (p.layout) vkDestroyPipelineLayout(device_, p.layout, nullptr);
            if (p.descriptors) vkDestroyDescriptorSetLayout(device_, p.descriptors, nullptr);
            return nullptr;
        }
        return &pipelines_.emplace(spec.name, p).first->second;
    }

    std::string shader_dir_;
    VkInstance instance_ = VK_NULL_HANDLE;
    VkPhysicalDevice physical_ = VK_NULL_HANDLE;
    VkPhysicalDeviceProperties properties_{};
    // maxStorageBufferRange, unless probe_cpu_storage_range measured more.
    std::atomic<VkDeviceSize> storage_range_limit_{0};
    // -1 not yet probed, 1 fused fma, 0 unfused (accepted on a CPU device only).
    std::atomic<int> fused_fma_{-1};
    std::once_flag fused_fma_once_;
    VkPhysicalDeviceMemoryProperties memory_properties_{};
    // Index of a host-visible device-local memory type, or UINT32_MAX when the
    // driver has none and every upload must be staged.
    uint32_t direct_memory_type_ = UINT32_MAX;
    VkDevice device_ = VK_NULL_HANDLE;
    VkQueue queue_ = VK_NULL_HANDLE;
    uint32_t queue_family_ = 0;
    VkCommandPool command_pool_ = VK_NULL_HANDLE;
    VkCommandBuffer batch_cmd_ = VK_NULL_HANDLE;
    VkFence batch_fence_ = VK_NULL_HANDLE;
    VkDescriptorPool desc_pool_ = VK_NULL_HANDLE;
    VkPipelineCache pipeline_cache_ = VK_NULL_HANDLE;
    bool pipeline_cache_dirty_ = false;
    bool batch_open_ = false;
    bool batch_has_work_ = false;
    uint32_t batch_desc_sets_ = 0;
    uint32_t batch_desc_bindings_ = 0;
    uint64_t current_batch_seq_ = 1;
    uint64_t completed_batch_seq_ = 0;
    Buffer inline_arena_;
    size_t inline_arena_used_ = 0;
    std::unordered_map<std::string, ComputePipeline> pipelines_;
    mutable std::mutex buffers_mutex_;
    std::mutex dispatch_mutex_;
    Buffer upload_staging_;
    Buffer read_staging_;
    bool transfer_timings_ = false;
    bool trace_dispatch_enabled_ = false;
    std::vector<Buffer*> buffers_;
    std::vector<Buffer*> deferred_destroy_;
    PoolAudit audit_;
    size_t frame_high_water_ = 0;
};

}  // namespace

Gpu* Gpu::create_vulkan(const std::string& shader_dir, std::string& error) {
    auto gpu = std::make_unique<VulkanGpu>(shader_dir);
    if (!gpu->initialize(error)) return nullptr;
    return gpu.release();
}

void Gpu::release_texture_static(void* pixels) { std::free(pixels); }

}  // namespace spk::gpu
#endif  // !__APPLE__
