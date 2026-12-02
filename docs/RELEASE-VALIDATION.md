# Desktop release candidate validation

## Environment

The short-clip tests used a Windows x64 build 26300 host, AMD Ryzen 7 9850X3D, NVIDIA RTX 5080 with 16 GiB of VRAM, and 32 GiB RAM. The portable application was exercised from independently extracted directories on F: with Chinese characters and spaces. The test launcher used a Windows-only PATH and a failing proxy for external web traffic. The EXE selected its included Node.js 24.14.1, Chromium 156, FFmpeg and FFprobe. This is an isolated test on the existing Windows machine. Windows Sandbox, a second operating-system installation and a physically disconnected network were outside this verification.

## Functional checks

- Blank project home and all six bundled templates.
- Synthetic audio and image import, real PCM and FFT, saved canvas and multi-singer lyrics.
- Loopback API refuses a request without the desktop session. Concurrent export submission is rejected. Reload surfaces the active export and cancellation releases the job.
- Cross-volume data transfer preserves the project and its playable export history. Backup and restore rebuild an audio cache. Confirming deletion of an isolated restored test project sends it to the Windows Recycle Bin.
- The portable window claims a single instance for its data directory. The final EXE exited after export, cancellation and restore. The process check found zero remaining executables from the test installation.
- SRT content, 4K H.264 and both 1080p CPU H.264 and transparent ProRes 4444 were tested with short clips.
- `npm run check` and `npm run build` completed. Vite reported a large frontend chunk and the dependency module directive warning.
- The packaged EXE is unsigned. The archive was checked by SHA-256 and inspected for user projects, audio, videos, model files, cache and database contents.

## Export performance

FFprobe confirmed stream dimensions, rate, frame count and clip duration. Fast GPU used native HTML-in-canvas on the RTX 5080 and WebCodecs software encoding. NVENC was verified with the separate Remotion pipeline.

| Fixture | Duration | Frames | Encoder | Independent F: run |
| --- | ---: | ---: | --- | ---: |
| Fast GPU 3840 × 2160, 60 FPS | 4 s | 240 | WebCodecs H.264, with AAC | 9.40 s |
| Remotion 1920 × 1080, 30 FPS | 3 s | 90 | libx264, with AAC | 20.71 s |
| Remotion spectrum 1920 × 1080, 30 FPS | 3 s | 90 | ProRes 4444 with alpha | 8.04 s |
| Remotion 1920 × 1080, 30 FPS | 3 s | 90 | h264_nvenc | 8.98 s |

Times include initialization and output writing for this short synthetic fixture. The NVENC row is from a separate F: session. The 15-second Phase 4 comparison measured 137.5 s for the original Remotion route and 16.0 s for Fast GPU. That approximately 8.6× result applies to the earlier browser workbench and a specific 4K60 project. The desktop table uses different clips and resolutions.

The desktop screenshots use synthetic test audio, demonstration lyrics and bundled templates. The export destination path is hidden in the public screenshot.

## Preserved development version

The v1.5.1 tag already contains confirmed project recycling, external-export safeguards, performer assignments, lyric regions, chorus display and backwards-compatible lyric projects. A read-only check opened the existing local project's current visual configuration and audio. The rollback tag and previous source archives remain in the original development workspace.

## Publication status

The initial Git history includes a song-specific README and source references. The prepared source snapshot starts from an audited file list. The binary bundle requires the [third-party review](../THIRD-PARTY-NOTICES.md) to be resolved before public distribution, a license decision for the application's own code and owner approval. Additional GPU, clean Windows and signature qualification remain pending.
