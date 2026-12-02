# Optional local lyric transcription

The core editor, manual lyric timing, audio analysis and export are available without a model. Automatic alignment is experimental. Review the output in the lyrics workbench.

1. Obtain the official [whisper.cpp b5907 release](https://github.com/ggml-org/whisper.cpp/releases/tag/b5907) for Windows x64. Use a CPU build first. The GPU option requires a CUDA build and compatible NVIDIA runtime.
2. Extract `whisper-cli.exe` and its companion DLLs from the same build. Place them under `data/ai/cpu/Release/` or `data/ai/gpu/Release/` next to the portable application. For the development workbench, use `tools/lyrics-ai/` with the same subdirectory structure.
3. Obtain a supported GGML model from the [official conversion repository](https://huggingface.co/ggerganov/whisper.cpp) and verify its published checksum. Place it under `data/ai/models/` in the portable application or `tools/lyrics-ai/models/` in development. The workbench lists the supported filenames installed in that directory.
4. Reopen the AI options in the lyrics workbench. Choose the detected CPU or CUDA runtime and the model. The first recognition can take longer while the model loads.

在便携版的 `data/ai/` 下安装推理程序和模型，再从歌词工作台选择 CPU 或 GPU。基础编辑和导出无需安装 AI。自动对齐仍处于实验阶段，识别和对齐结果均需人工复核。
