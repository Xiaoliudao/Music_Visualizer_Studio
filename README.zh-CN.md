<p align="center"><img src="docs/images/logo.png" width="88" alt="Music Visualizer Studio 标识"></p>

# Music Visualizer Studio

Windows x64 本地音乐可视化与歌词视频编辑器。用自由画布和图层编排场景，让画面响应真实音频，最高导出 4K 60 FPS。

**源码快照 v2.0.0-rc.1** · [English](README.md) · [发布说明](docs/RELEASE.md)

**Windows Portable Release — Pending third-party distribution license review.** Windows 便携版公开下载待第三方分发许可审查。

## 实际成片展示

[在 Bilibili 播放实际成片](https://www.bilibili.com/video/BV1mC1VzJEhY/)

## 工作台

![桌面画布中的黑胶布局和双语歌词](docs/images/desktop-canvas.jpg)

- 自由画布、图层和六种视觉模板。
- 11 种真实频谱或波形驱动的可视化样式。
- 多语言歌词、多歌手、对唱和合唱、卡拉 OK 及逐字打轴。
- Fast GPU、Remotion、透明素材及 SRT 导出。
- 本地项目管理、工程备份与恢复、可选离线 AI 歌词识别。


<details>
<summary>更多桌面界面</summary>

- [工作台项目首页](docs/images/desktop-home.jpg)
- [视觉模板库](docs/images/desktop-templates.jpg)
- [频谱样式选择](docs/images/desktop-spectrum.jpg)
- [歌词工作台](docs/images/desktop-lyrics.jpg)与[多歌手管理](docs/images/desktop-singers.jpg)
- [视频导出](docs/images/desktop-export.jpg)

</details>

## 实测渲染性能

测试使用 Windows x64、Ryzen 7 9850X3D、RTX 5080 和 32 GiB 内存，在本机桌面候选版上运行。耗时包含初始化和文件写入。

| 导出 | 成片 | 实测耗时 |
| --- | ---: | ---: |
| Fast GPU，4K 60 FPS H.264 | 4 秒，240 帧 | 9.40 秒 |
| Remotion，1080p 30 FPS CPU H.264 | 3 秒，90 帧 | 20.71 秒 |
| Remotion，1080p 30 FPS 透明 ProRes 4444 | 3 秒，90 帧 | 8.04 秒 |
| Remotion，1080p 30 FPS NVIDIA NVENC | 3 秒，90 帧 | 8.98 秒 |

表中片段的格式与分辨率各异。此前同项目的 4K 对照数据和本次验收范围见[实测记录](docs/RELEASE-VALIDATION.md)。

## 渲染与可选 AI

Fast GPU 使用 Chromium 的 GPU 图形合成及 WebCodecs 软件 H.264 编码。Remotion 提供兼容渲染、CPU 编码、经实际验证后的 NVIDIA NVENC 和透明 ProRes 4444。高速引擎的限制可在导出面板查看。

基础编辑、手动歌词和视频导出无需安装 AI。[本地 AI 安装说明](docs/LOCAL-AI.md)包含 CPU、CUDA 和模型安装目录。自动歌词对齐仍处于实验阶段，需人工复核。

候选 EXE 未签名，Windows 可能显示 SmartScreen 提示。当前目标平台是 Windows x64。独立干净 Windows 系统和其他显卡仍需验收。

## 开发与构建

开发机需要 Windows x64、Node.js 22.18 或更新版本及 npm。浏览器工作台使用本机的 Chrome 或 Edge 与 FFmpeg。请在可写目录中运行。

```powershell
npm ci
npm run dev
```

浏览器生产模式可运行 `start.bat`。打开工作台后新建项目、导入音频，再选择模板或编辑画布。自动模式优先使用兼容的 Fast GPU 路径。

- `npm run check` 检查 TypeScript。
- `npm run build` 构建 Web 前端。
- `npm run package:win` 使用锁定的依赖和媒体运行库在本机生成候选包。
- `npm run release:prepare` 生成按白名单筛选的源码包。

Electron 管理窗口和本机 Node.js 服务。React 与 TypeScript 实现编辑器。SQLite 保存导出历史和全局任务锁。渲染与封装使用 Chromium、Remotion、WebCodecs 和 FFmpeg。

画布常用快捷键为 Space 播放、Ctrl+Z 撤销、Ctrl+Shift+Z 重做。移动图层时按住 Alt 可临时关闭吸附。

## 许可证

软件自身许可证由项目所有者决定。各第三方组件适用各自条款，详见[第三方许可说明](THIRD-PARTY-NOTICES.md)和[分发审查](docs/DISTRIBUTION.md)。
