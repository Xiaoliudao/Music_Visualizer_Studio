# Source publication and Windows distribution review

**Windows Portable Release — Pending third-party distribution license review.**

The public Git snapshot contains application source, artwork cleared for this repository, build scripts, dependency manifests and documentation. Readers who install or use dependencies receive them from their respective upstream distributions under those projects’ terms. The application’s own license remains for its owner to decide.

## Remotion 4.0.547

The inventory below comes from the Windows candidate's installed npm manifests and license files. All 22 packages listed are version 4.0.547.

| Where used | License reported by the package | Packages |
| --- | --- | --- |
| Direct dependencies | Remotion License, `SEE LICENSE IN LICENSE.md` | `remotion`, `@remotion/bundler`, `@remotion/player`, `@remotion/renderer`, `@remotion/web-renderer` |
| Transitive dependencies in the candidate | Remotion License, `SEE LICENSE IN LICENSE.md` | `@remotion/compositor-win32-x64-msvc`, `@remotion/effects`, `@remotion/media`, `@remotion/sdk`, `@remotion/studio-protocol` |
| Transitive dependencies in the candidate | MIT | `@remotion/captions`, `@remotion/codemods`, `@remotion/elevenlabs`, `@remotion/licensing`, `@remotion/media-utils`, `@remotion/openai-whisper`, `@remotion/paths`, `@remotion/streaming`, `@remotion/studio`, `@remotion/studio-shared`, `@remotion/timeline-utils`, `@remotion/zod-types` |

Several MIT-marked npm packages lack a top-level license file in the inspected installation. Collect the applicable copyright and permission texts from the pinned upstream source before a binary release. Six additional optional compositor variants for macOS and Linux appear in the lockfile. The Windows candidate uses the Windows variant. The FFmpeg build inside that variant has a separate license. [Pinned Remotion license](https://github.com/remotion-dev/remotion/blob/v4.0.547/LICENSE.md) · [Remotion 4.0 terms](https://www.remotion.dev/docs/terms-4-0)

| Activity | Scope |
| --- | --- |
| Publish the original application source | The snapshot references third-party dependencies in the npm manifests and lockfile. The maintenance scripts describe how to retrieve those dependencies for a local build. |
| Install through npm | Developers download the pinned dependencies from their upstream distribution and use them under the applicable terms. |
| Publish a standalone Electron ZIP | The candidate includes a built frontend, installed Remotion packages, platform compositor and media binaries. Desktop bundling and redistribution require separate review. |
| Render offline through the GUI | End users provide media, lyrics and project parameters. Fast GPU and Remotion run on the end user’s machine. The UI does not expose a Remotion code editor or code-upload feature. The portable files can still be inspected on disk. |

### Questions for Remotion

1. May an individual publish this free, offline Electron application with the pinned 4.0.547 packages and compiled frontend? Does the Free License cover that distribution, or is a separate written grant needed?
2. Are the GUI and project-parameter interface sufficient as an abstraction when the portable ZIP also contains readable JavaScript, package files and project-rendering source? Are there required changes to what is shipped?
3. Who is the licensee for offline GUI rendering on a recipient's computer, and do recipients need their own entitlement? Do any reporting, license-key, network or per-render requirements apply to a free individual publisher?
4. Which notices, attribution, release-page wording and end-user terms are required? Please confirm the correct corresponding source for the Windows FFmpeg build and the redistribution terms of separately bundled build inputs.
5. Under 5.0, does the Company License requirement after maintenance ends, and the requirement to renew after a new release, apply to an individual otherwise eligible for the Free License?

### Remotion 5.0 assessment

The announced 5.0 terms explicitly allow native application distribution with an abstraction between the user and Remotion. They retain applicable license and reporting obligations. The native distribution section also describes a one-year active Company License requirement after maintenance ends and renewal after a later release. The way that clause applies to an otherwise Free License individual and an offline, freely available app warrants written clarification. This makes 5.0 a potential route with conditions. The project continues to use 4.0.547. [Native application distribution](https://www.remotion.dev/docs/terms#native-application-distribution) · [License FAQ](https://www.remotion.dev/docs/license/faq)

## FFmpeg and FFprobe

The four executables were run with `-version` and `-L`. The [build manifest](FFMPEG-BUILDS.json) records exact executable SHA-256 values, file sizes, full configure output, compiler versions and binary provenance.

| Build in the candidate | Verified identity | Corresponding-source inputs |
| --- | --- | --- |
| Standalone FFmpeg and FFprobe, with shared FFmpeg DLLs | FFmpeg-Builds `n8.1.3-39-g660b5aa7db-20261121`, LGPL-3.0-or-later. Both executables and all seven DLLs match the pinned upstream release archive by SHA-256. | FFmpeg commit `660b5aa7dbce1f95cb04b3c7b8e94d79f893d15d`, FFmpeg-Builds recipe commit `7f2a6b1050d302144de8366afa37a75e46f326aa`, and the patch, Docker and build scripts at that revision. Capture the exact resolved revisions and notices for the enabled libraries incorporated into the DLLs. The recipe snapshot and the FFmpeg core by themselves do not resolve fetched or floating inputs. [Binary release](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-11-21-12-37) · [Core source](https://github.com/FFmpeg/FFmpeg/tree/660b5aa7dbce1f95cb04b3c7b8e94d79f893d15d) · [Build recipe](https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/7f2a6b1050d302144de8366afa37a75e46f326aa) |
| FFmpeg and FFprobe shipped in `@remotion/compositor-win32-x64-msvc` | FFmpeg `n7.1`, GPL-2.0-or-later. Both executables and all 14 DLLs match Remotion's verified Windows archive by SHA-256. Configure results include GPL, x264, x265 and `libfdk-aac`. Remotion identifies its AAC input as `fdk-aac-free`. | FFmpeg `n7.1`, the upstream DLL archive’s legacy provenance, the patches and build scripts imported into the monorepo, and exact sources for prebuilt inputs such as x265, libvpx and MinGW runtime libraries. Verify `msvcr100.dll` redistribution separately. [Remotion acknowledgements](https://www.remotion.dev/docs/acknowledgements) · [4.0.547 build scripts](https://github.com/remotion-dev/remotion/tree/v4.0.547/packages/compositor/ffmpeg/build) · [Original provenance manifest](https://github.com/remotion-dev/remotion/blob/a8d1f53bc8aaad77806ac53325f4e613f62d45e6/packages/compositor/ffmpeg/assets.json) |

Electron's own Chromium media library is covered by the separate Electron/Chromium notices and will also need its existing attribution carried forward.

### Plan for a later binary release

1. For the standalone build, freeze a source manifest for the release archive and all applicable linked inputs. Prepare an archive with FFmpeg sources, resolved dependency sources, patches, license and copyright texts, build scripts and exact configuration. Keep the shared DLLs replaceable and check the LGPL installation and relinking conditions for the released package.
2. For Remotion's FFmpeg, verify its historical patch set and the source, build scripts and license for each applicable shipped or linked component. Use the original matching artifacts where available. If a particular prebuilt input cannot be tied to source, rebuild with verified inputs and replace that build as a matched set. Remotion's Windows compositor expects the FFmpeg 7.1 ABI and specific codec and filter capabilities. Before choosing a replacement, regression-test CPU H.264, NVENC, SRT, PNG/alpha and ProRes 4444. The standalone LGPL FFmpeg 8.1 DLLs are a different ABI and lack `libx264` in this build.
3. With the cleared binary release, attach `FFmpeg-Standalone-Windows-x64-corresponding-source.tar.gz` and `FFmpeg-Remotion-Windows-x64-corresponding-source.tar.gz` to the same GitHub Release. Put source links, version identifiers and SHA-256 values in the release notes and the installed notices. Include the text for the actual LGPL or GPL version and the upstream notices. Check that a recipient can retrieve the matching source freely via the same download page.

The source inputs collected locally are evidence toward these archives. Both completed corresponding-source archives remain pending while the unresolved inputs above are checked. [FFmpeg license guidance](https://ffmpeg.org/legal.html)
