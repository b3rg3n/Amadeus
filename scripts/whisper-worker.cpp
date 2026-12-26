#include "whisper.h"
#include "ggml-backend.h"
#include <cstdlib>
#ifdef _WIN32
#include "whisper-parent.h"
#endif
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fcntl.h>
#ifdef _WIN32
#include <io.h>
#endif
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace {
using clock_type = std::chrono::steady_clock;
double elapsed(clock_type::time_point start) {
    return std::chrono::duration<double, std::milli>(clock_type::now() - start).count();
}

// Each frame is a command byte followed by a little-endian uint32 length and payload.
enum : uint8_t { initialize = 1, recognize, cancel, shutdown, ready = 11, transcript, cancelled, failure };
constexpr uint32_t max_frame = 60 * WHISPER_SAMPLE_RATE * 2 + 8192;
struct frame { uint8_t type = 0; std::string bytes; };

bool receive(frame & message) {
    uint32_t size;
    if (fread(&message.type, 1, 1, stdin) != 1 || fread(&size, 4, 1, stdin) != 1 || size > max_frame) return false;
    message.bytes.resize(size);
    return fread(message.bytes.data(), 1, size, stdin) == size;
}

void send(uint8_t type, const std::string & payload = {}) {
    const auto size = static_cast<uint32_t>(payload.size());
    fwrite(&type, 1, 1, stdout);
    fwrite(&size, 4, 1, stdout);
    fwrite(payload.data(), 1, size, stdout);
    fflush(stdout);
}

struct mailbox {
    std::mutex mutex;
    std::condition_variable changed;
    frame next;
    bool stopping = false;
    std::atomic<bool> abort{false};

    void read() {
        frame message;
        while (receive(message)) {
            {
                std::lock_guard<std::mutex> lock(mutex);
                if (message.type == shutdown) {
                    stopping = true;
                    abort = true;
                } else if (message.type == cancel) {
                    abort = true;
                } else {
                    if (next.type || (message.type != initialize && message.type != recognize)) std::_Exit(1);
                    abort = false;
                    next = std::move(message);
                }
            }
            changed.notify_one();
            if (stopping) return;
        }
        // Loss of the private pipe is also fatal, including during native inference.
        std::_Exit(1);
    }

    frame take() {
        std::unique_lock<std::mutex> lock(mutex);
        changed.wait(lock, [this] { return stopping || next.type; });
        if (stopping) return {};
        frame result = std::move(next);
        next = {};
        return result;
    }
};

struct backend_log { bool gpu_active = false; bool failed = false; };
void log_backend(ggml_log_level, const char * text, void * data) {
    auto & log = *static_cast<backend_log *>(data);
    if (std::strstr(text, "whisper_backend_init_gpu: using ") &&
        (std::strstr(text, "using Vulkan") || std::strstr(text, "using Metal"))) log.gpu_active = true;
    if (std::strstr(text, "failed to initialize") || std::strstr(text, "no GPU found")) log.failed = true;
}

bool recognize_audio(whisper_context * context, const std::string & request, std::atomic<bool> & abort) {
    const auto end = request.find('\n');
    if (end == std::string::npos) return false;
    const auto prompt_end = request.find('\n', end + 1);
    if (prompt_end == std::string::npos) return false;
    char language[16]{};
    int threads = 0, beam = 0;
    if (std::sscanf(request.substr(0, end).c_str(), "%15s %d %d", language, &threads, &beam) != 3 ||
        threads < 1 || threads > 64 || beam < 1 || beam > 8) return false;
    const auto prompt = request.substr(end + 1, prompt_end - end - 1);
    const auto bytes = request.size() - prompt_end - 1;
    if (bytes <= 44 || (bytes - 44) % 2 || bytes - 44 > 60 * WHISPER_SAMPLE_RATE * 2) return false;
    const auto * pcm = reinterpret_cast<const uint8_t *>(request.data() + prompt_end + 1 + 44);
    std::vector<float> samples((bytes - 44) / 2);
    for (size_t i = 0; i < samples.size(); ++i) {
        const auto sample = static_cast<int16_t>(pcm[2*i] | (pcm[2*i + 1] << 8));
        samples[i] = sample / 32768.0f;
    }
    auto params = whisper_full_default_params(WHISPER_SAMPLING_BEAM_SEARCH);
    params.n_threads = threads;
    params.beam_search.beam_size = beam;
    params.greedy.best_of = 5; // Match the CLI defaults during temperature fallback.
    params.language = language;
    params.initial_prompt = prompt.empty() ? nullptr : prompt.c_str();
    params.no_context = true;
    params.no_timestamps = true;
    params.print_progress = params.print_realtime = params.print_timestamps = false;
    params.abort_callback = [](void * data) { return static_cast<std::atomic<bool> *>(data)->load(); };
    params.abort_callback_user_data = &abort;
    const auto start = clock_type::now();
    const int result = abort ? -1 : whisper_full(context, params, samples.data(), static_cast<int>(samples.size()));
    const double processing = elapsed(start);
    if (abort) send(cancelled);
    else if (result != 0) return false;
    else {
        std::string output = std::to_string(processing) + '\n';
        for (int i = 0; i < whisper_full_n_segments(context); ++i) output += whisper_full_get_segment_text(context, i);
        send(transcript, output);
    }
    return true;
}
}

int main() {
#ifdef _WIN32
    if (!whisper_watch_parent()) return 1;
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    mailbox input;
    std::thread listener([&input] { input.read(); });
    backend_log backend;
    whisper_log_set(log_backend, &backend);
    std::unique_ptr<whisper_context, decltype(&whisper_free)> context(nullptr, whisper_free);
    for (auto message = input.take(); message.type; message = input.take()) {
        if (message.type == initialize && !context) {
            const auto end = message.bytes.find('\n');
            if (end == std::string::npos) std::_Exit(1);
            const int gpu = std::stoi(message.bytes.substr(0, end));
            const auto start = clock_type::now();
#ifdef _WIN32
            ggml_backend_load_all();
#endif
            auto params = whisper_context_default_params();
            params.use_gpu = gpu >= 0;
            params.gpu_device = gpu >= 0 ? gpu : 0;
            context.reset(whisper_init_from_file_with_params(message.bytes.c_str() + end + 1, params));
            if (!context || (params.use_gpu && (!backend.gpu_active || backend.failed))) {
                send(failure);
                continue;
            }
            send(ready, std::to_string(elapsed(start)));
        } else if (message.type != recognize || !context || !recognize_audio(context.get(), message.bytes, input.abort)) {
            send(failure);
        }
    }
    listener.join();
}
