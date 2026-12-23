#pragma once
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <cstdlib>

// The inherited PID is only a lookup key. The watchdog waits on a kernel handle
// to the exact parent process, and refuses a PID recycled after this child started.
inline bool whisper_watch_parent() {
    const char * value = std::getenv("AMADEUS_WHISPER_PARENT_PID");
    if (!value) return true; // Also allow using the tools directly from a terminal.
    HANDLE parent = OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, std::strtoul(value, nullptr, 10));
    if (!parent) return false;
    FILETIME parent_start, child_start, exit_time, kernel, user;
    if (!GetProcessTimes(parent, &parent_start, &exit_time, &kernel, &user) ||
        !GetProcessTimes(GetCurrentProcess(), &child_start, &exit_time, &kernel, &user) ||
        CompareFileTime(&parent_start, &child_start) > 0) {
        CloseHandle(parent);
        return false;
    }
    HANDLE thread = CreateThread(nullptr, 0, [](LPVOID handle) -> DWORD {
        WaitForSingleObject(handle, INFINITE);
        TerminateProcess(GetCurrentProcess(), 1);
        return 0;
    }, parent, 0, nullptr);
    if (!thread) { CloseHandle(parent); return false; }
    CloseHandle(thread);
    return true;
}
