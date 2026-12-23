#include "ggml-backend.h"
#include "whisper-parent.h"
#include <cstdio>
#include <cstring>

int main() {
    if (!whisper_watch_parent()) return 1;
    ggml_backend_load_all();
    int gpu = 0;
    for (size_t i = 0; i < ggml_backend_dev_count(); ++i) {
        auto device = ggml_backend_dev_get(i);
        auto type = ggml_backend_dev_type(device);
        if (type != GGML_BACKEND_DEVICE_TYPE_GPU && type != GGML_BACKEND_DEVICE_TYPE_IGPU) continue;
        if (std::strncmp(ggml_backend_dev_name(device), "Vulkan", 6) == 0) {
            size_t free = 0, total = 0;
            ggml_backend_dev_memory(device, &free, &total);
            std::printf("%d\t%zu\t%s\n", gpu, total, ggml_backend_dev_description(device));
        }
        ++gpu;
    }
}
