#!/bin/bash
set -euo pipefail
case "$ARCH" in
  arm64) cpu=arm64; metal=ON ;;
  x64) cpu=x86_64; metal=OFF ;;
  *) exit 2 ;;
esac
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
commit=5eaee0cc9024eb9e9a99469199920c8b7f5cb9ec
fetch() {
  curl -fsSL --retry 3 "$1" -o "$2"
  echo "$3  $2" | shasum -a 256 -c -
}
fetch "https://codeload.github.com/ggml-org/whisper.cpp/zip/$commit" "$work/source.zip" 57b04e08778680fc59979126ec9159d90e6771f918296a7dd6019f7156463529
unzip -q "$work/source.zip" -d "$work"
src="$work/whisper.cpp-$commit"
cp scripts/whisper-worker.cpp "$src/"
cat >> "$src/CMakeLists.txt" <<'EOF'

add_executable(whisper-worker whisper-worker.cpp)
set_target_properties(whisper-worker PROPERTIES RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin")
target_compile_features(whisper-worker PRIVATE cxx_std_17)
target_link_libraries(whisper-worker PRIVATE whisper ggml)
EOF
cmake -S "$src" -B "$work/build" -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_OSX_ARCHITECTURES="$cpu" -DCMAKE_APPLE_SILICON_PROCESSOR="$cpu" -DCMAKE_OSX_DEPLOYMENT_TARGET=13.0 \
  -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DGGML_METAL="$metal" -DGGML_METAL_EMBED_LIBRARY=ON \
  -DGGML_AVX=OFF -DGGML_AVX2=OFF -DGGML_FMA=OFF -DGGML_F16C=OFF \
  -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=OFF -DWHISPER_BUILD_SERVER=OFF
cmake --build "$work/build" --parallel 3 --target whisper-worker
mkdir -p whisper/mac
install -m 755 "$work/build/bin/whisper-worker" whisper/mac/whisper-worker
lipo whisper/mac/whisper-worker -verify_arch "$cpu"
codesign --force --sign - whisper/mac/whisper-worker
cp "$src/LICENSE" whisper/LICENSE-whisper.txt
cp "$src/samples/jfk.wav" "$RUNNER_TEMP/jfk.wav"
model=ggml-base-q5_1.bin
fetch "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/$model" "whisper/$model" 422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898
