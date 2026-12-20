# VM Go

VM Go is a browser-based virtual-machine manager prototype with its own native sparse disk container: **VMIG (`.vmig`)**. The project is static HTML/CSS/JavaScript and can be hosted on GitHub Pages or run in NW.js.

## What works in this build

- Create, configure, select, clone, and delete virtual-machine profiles. Cloning copies configuration, not disk contents.
- Per-VM memory settings from 128 MB to 16,384 MB.
- Sparse virtual disks from 64 MB to 100,000 MB, stored as 1 MiB blocks in IndexedDB.
- Export a selected disk as a sparse `.vmig` file and import a `.vmig` file into the selected VM.
- VMIG v1 binary header, JSON metadata, block table, validation, and sparse zero-fill semantics.
- Local VM profile and checkpoint metadata persistence.
- v86 x86 emulator adapter integration point. A compatible runtime and firmware assets must be supplied separately. Current upstream v86 emulates x86 hardware but does not implement x86-64 extensions, so it cannot run 64-bit guest kernels.
- v64 x86-64 adapter integration code; the upstream v64 runtime must be cloned and built before guest execution is available.

## Important distinction: manager vs. execution engine

This build is a **VM manager and disk-storage prototype**, not yet a complete production hypervisor. The dashboard's CPU/network/I/O figures are illustrative, not host telemetry. Checkpoints currently save configuration/status metadata only; they do not capture guest RAM or disk state. Cloning creates a new profile but does not duplicate the source disk's contents.

The v86 adapter only reports a VM as running after its emulator runtime starts. It currently passes selected boot media to v86 as a virtual CD-ROM. **The VMIG virtual hard disk is not yet connected to either emulator's writable IDE/SATA controller**, so imported `.vmig` contents are managed by VM Go but are not yet the guest's boot/data drive. v86 RAM must be a power of two, so VM Go validates those RAM settings for v86.

The v64 adapter is wired to the upstream v64 `V86` API. It requests an x86-64 CPU and Q35 machine, but it cannot boot until the v64 runtime build and BIOS assets are present in `vendor/v64/`.

## Native disk format: `.vmig`

VMIG is VM Go's native virtual disk format. It is not merely an `.img` renamed to `.vmig`.

- Magic: `VMIG`
- Version: 1
- Header: 64 bytes, little-endian
- Block size: 1 MiB
- Sparse: only allocated blocks are stored; missing blocks read as zero
- Metadata: UTF-8 JSON

See [VMIG-FORMAT.md](VMIG-FORMAT.md) for the binary specification. A VMIG file stores the virtual disk only; it does not include VM RAM, CPU state, snapshots, or boot ISO files.

The current browser import path validates the complete block table and writes one data block at a time. Export gathers allocated IndexedDB blocks into a downloadable Blob, so extremely large fully allocated disks can still exceed browser memory limits. Actual IndexedDB quota is controlled by the browser/device and may be much smaller than the configured 100 GB virtual capacity.

## Run locally

From this folder:

```bash
python -m http.server 8000
```

Open `http://localhost:8000`.

## Publish on GitHub Pages

1. Push the contents of this folder to a GitHub repository.
2. Open **Settings → Pages**.
3. Select **Deploy from a branch**, branch `main`, folder `/ (root)`.
4. Save and open the published Pages URL.

GitHub Pages serves the manager as a static site. It does not run a VM server or provide server-side virtualization. Each visitor's browser runs the application and is subject to that device's storage and CPU limits. GitHub Pages also does not let you configure arbitrary COOP/COEP response headers; if a particular emulator build requires cross-origin isolation / `SharedArrayBuffer`, use a host that can set those headers or a compatible non-threaded emulator build.

## Run/package with NW.js on Windows

1. Download the Windows x64 NW.js runtime from [nwjs.io](https://nwjs.io/).
2. Extract it and copy this project's files (including `package.json`) into the NW.js app directory beside `nw.exe`, or ZIP the project contents with `package.json` at the archive root and name it `package.nw`.
3. Launch `nw.exe` with `package.nw` beside it, or run the unpacked app directory.
4. Distribute the app together with the NW.js runtime files. An installer or a truly single-file executable requires an additional packaging step.

NW.js provides a desktop Chromium shell; it does not turn browser code into a hardware hypervisor. Real guest execution still depends on the emulator backend and firmware files.

## Project files

- `index.html` — interface and controls
- `styles.css` — dark VM Go theme
- `app.js` — VM profiles, lifecycle controls, dashboard, VMIG import/export
- `storage-engine.js` — IndexedDB sparse block device and VMIG v1 reader/writer
- `vm-adapters.js` — v86 and v64 x86-64 execution adapters
- `package.json` — NW.js app manifest
- `VMIG-FORMAT.md` — native file-format specification


## v64 x86-64 engine integration

VM Go's `v64` engine adapter now targets the public `speedyHKjournalist/v64` emulator API. It requests an x86-64 CPU, Q35 machine, ACPI, configurable CPU cores and v64 extended guest memory. v64's normal WebAssembly memory setting is capped below 2 GiB; larger x86-64 guest RAM is requested through its extended-memory facility and may be slower or fail if the host cannot allocate it. The adapter expects the built v64 runtime at `vendor/v64/`.

### Add and build the v64 source on Windows

From the VM Go project folder, run:

```powershell
git clone https://github.com/speedyHKjournalist/v64.git vendor/v64
```

Build v64 using its documented toolchain (Rust with `wasm32-unknown-unknown`, a compatible Clang, Java, Node.js and npm):

```powershell
cd vendor/v64
npm ci
make all
```

The v64 project documents its optimized runtime under `build/`, including `libv86.mjs`, `v86.wasm`, `v86-parallel.wasm` and worker scripts. Keep the complete `vendor/v64/build/` and `vendor/v64/bios/` folders in place. The adapter imports `build/libv86.mjs` and points `wasm_path` to `build/v86.wasm`. The v64 API intentionally retains the `V86` / `libv86` naming.

### Current integration boundary

- `.iso` boot media is attached as a virtual CD-ROM.
- `.img` and `.bin` boot media are attached as temporary in-memory hard disks.
- v64 runs x86-64 guests; its upstream project also documents x86 and ARM64 modes.
- VM Go's `.vmig` sparse disk is still managed by VM Go's IndexedDB storage engine. It is **not yet exposed as a writable v64 disk backend**. Do not treat a VMIG import as a bootable guest hard drive yet. A VMIG-to-v64 block backend (or a safe disk-service bridge) is the next engineering step.
- Browser multi-core execution requires cross-origin isolation headers (`COOP: same-origin` and `COEP: require-corp`). Without those headers, v64 can fall back to cores taking turns on one thread.

See the upstream repository and README for full build prerequisites, emulator configuration, supported devices and guest compatibility: https://github.com/speedyHKjournalist/v64


## This build's appearance and persistence updates

- Dark and light themes are available from the title bar and Global Settings. The selected theme is remembered in local browser storage.
- VM Go profile and snapshot metadata are checkpointed every 1 second. The title bar shows the latest checkpoint time.
- Sparse VMIG v1 import/export is available through the VMIG controls. The format specification is in `VMIG-FORMAT.md`.
- Sparse disk block writes are committed to IndexedDB by the storage engine as writes complete; the 1-second timer checkpoints VM profiles. This is not a guarantee of a full guest RAM/CPU-state snapshot.
- **Runtime limitation:** the current emulator adapters do not yet bridge guest hard-disk writes to the VMIG block device. The v64 adapter currently reports this limitation; the IMG path is a temporary in-memory attachment. VMIG import/export works as a disk-container workflow, but this build should not be described as having fully persistent guest disk I/O.
- **Background image:** the source ZIP did not contain the referenced background image. Re-upload that image to add it as the actual wallpaper; this build retains a translucent visual treatment ready for the wallpaper.
