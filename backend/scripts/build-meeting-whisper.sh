#!/bin/sh
set -eu
revision=2eeeba56e9edd762b4b38467bab96c2517163158
mkdir -p /tmp/whisper-src /opt/meeting-whisper
curl -fLsS --retry 3 "https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/$revision" -o /tmp/whisper.tar.gz
tar -xzf /tmp/whisper.tar.gz -C /tmp/whisper-src --strip-components=1
cmake -S /tmp/whisper-src -B /tmp/whisper-build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DWHISPER_BUILD_TESTS=OFF
cmake --build /tmp/whisper-build --target whisper-cli -j 2
cp /tmp/whisper-build/bin/whisper-cli /tmp/whisper-src/LICENSE /opt/meeting-whisper/
# The original model and whisper.cpp are both MIT-licensed.
sed 's/Copyright (c) 2023-2024 The ggml authors/Copyright (c) 2022 OpenAI/' /tmp/whisper-src/LICENSE > /opt/meeting-whisper/MODEL-LICENSE
curl -fLsS --retry 3 "${MEETING_WHISPER_MODEL_URL:-https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base-q5_1.bin?download=true}" -o /opt/meeting-whisper/base.bin
echo '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898  /opt/meeting-whisper/base.bin' | sha256sum -c -
