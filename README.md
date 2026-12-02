<p align="center"><img src="docs/images/logo.png" width="88" alt="Music Visualizer Studio logo"></p>

# Music Visualizer Studio

Windows x64 music visualizer and lyric video editor. Build a scene on a free canvas, sync designs to real audio and render locally at up to 4K 60 FPS.

**Source snapshot v2.0.0-rc.1** · [简体中文](README.zh-CN.md) · [Release notes](docs/RELEASE.md)

**Windows Portable Release — Pending third-party distribution license review.**

## Demo — Created with Music Visualizer Studio

[Watch the finished music video on Bilibili](https://www.bilibili.com/video/BV1mC1VzJEhY/)

## Studio

![Desktop canvas with a vinyl layout and bilingual lyrics](docs/images/desktop-canvas.jpg)

- Free canvas, layers and six reusable visual templates.
- Eleven visualization styles powered by real spectrum and waveform data.
- Multilingual lyrics, singer assignments and duet and chorus layouts, karaoke and word timing.
- Fast GPU and Remotion export engines, transparent layers and SRT subtitles.
- Local project library, backup and restore, and optional offline lyric transcription.


<details>
<summary>Desktop screenshots</summary>

- [Studio home](docs/images/desktop-home.jpg)
- [Visual templates](docs/images/desktop-templates.jpg)
- [Audio visualization styles](docs/images/desktop-spectrum.jpg)
- [Lyric workbench](docs/images/desktop-lyrics.jpg) and [singer management](docs/images/desktop-singers.jpg)
- [Video export](docs/images/desktop-export.jpg)

</details>

## Rendering benchmarks

Windows x64, Ryzen 7 9850X3D, RTX 5080 and 32 GiB RAM. These local desktop candidate runs include initialization and file writing.

| Export | Clip | Elapsed |
| --- | ---: | ---: |
| Fast GPU, 4K 60 FPS H.264 | 4 s, 240 frames | 9.40 s |
| Remotion, 1080p 30 FPS CPU H.264 | 3 s, 90 frames | 20.71 s |
| Remotion, 1080p 30 FPS transparent ProRes 4444 | 3 s, 90 frames | 8.04 s |
| Remotion, 1080p 30 FPS NVIDIA NVENC | 3 s, 90 frames | 8.98 s |

The clips use different formats and resolutions. See the [validation record](docs/RELEASE-VALIDATION.md) for the earlier same-project 4K comparison and test limitations.

## Export and optional AI

Fast GPU uses Chromium GPU composition and WebCodecs software H.264 encoding. Remotion supplies the compatibility path, CPU H.264, verified NVIDIA NVENC and transparent ProRes 4444 where supported. Unsupported Fast GPU effects and formats use Remotion when Auto is selected.

The editor and export run locally without AI components. See [local AI installation](docs/LOCAL-AI.md) for optional whisper.cpp and model setup. Automatic alignment is experimental and requires human review.

The candidate executable is unsigned and may prompt Windows SmartScreen. Windows x64 is the current target. A separate clean Windows installation and additional graphics cards still need qualification.

## Development

Use Windows x64 with Node.js 22.18 or newer and npm. The browser workbench uses a local Chrome or Edge and FFmpeg. Start from a writable directory.

```powershell
npm ci
npm run dev
```

`start.bat` starts the browser-based production workbench. Create a project, import audio and choose a template or edit the canvas. Auto prefers Fast GPU for compatible compositions.

- `npm run check` checks TypeScript.
- `npm run build` builds the web frontend.
- `npm run package:win` builds the Windows candidate locally, using the locked dependencies and pinned media runtimes.
- `npm run release:prepare` builds the allowlisted source snapshot.

Electron owns the window and starts the loopback Node.js service. React and TypeScript power the editor, SQLite persists export history and the shared task lock, and Chromium, Remotion, WebCodecs and FFmpeg render and package media.

Keyboard shortcuts include Space for playback in the canvas, Ctrl+Z for undo and Ctrl+Shift+Z for redo. When moving layers, hold Alt to suspend snapping temporarily.

## License

The studio's own license is pending the owner's decision. Third-party components have separate terms. See the [third-party notices](THIRD-PARTY-NOTICES.md) and [distribution review](docs/DISTRIBUTION.md).
