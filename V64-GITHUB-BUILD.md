# Build the v64 runtime for VM Go on GitHub

VM Go's v64 adapter expects the built emulator files at `vendor/v64/`. The v64
repository is source code; simply cloning it does not provide the built browser
runtime. This workflow builds it and packages the files VM Go expects.

## Build it on GitHub

1. Push the complete VM Go project, including `.github/workflows/build-v64-runtime.yml`, to your GitHub repository.
2. Open the repository's **Actions** tab.
3. Select **Build v64 runtime for VM Go**.
4. Click **Run workflow** and wait for the job to finish successfully.
5. Open the completed workflow run and download the **vmgo-v64-runtime** artifact.
6. Extract the artifact into the root of your VM Go repository (the same folder as `index.html`).
7. Commit and push the new `vendor/v64/` folder to GitHub.
8. Wait for GitHub Pages to redeploy, then reload VM Go.

The resulting layout must include:

```text
VM Go/
  index.html
  app.js
  vm-adapters.js
  vendor/
    v64/
      build/
        libv86.mjs
        v86.wasm
        ...other v64 build files...
      bios/
        seabios.bin
        vgabios.bin
        ...
```

Keep the complete `build/` and `bios/` directories. The runtime can load worker,
WASM, and graphics-adapter files in addition to the two named files above.

## What this enables

- The existing `V64Adapter` can load the v64 `V86` API from
  `vendor/v64/build/libv86.mjs`.
- Its x86-64 guest configuration uses `vendor/v64/build/v86.wasm` and the
  SeaBIOS/VGA BIOS files under `vendor/v64/bios/`.
- The v64 project also supports 32-bit x86 mode, but VM Go's current `v86`
  adapter is still a separate adapter and is not automatically replaced by
  this workflow.

## Important limitations

- This builds and supplies the v64 emulator runtime; it does not install
  Windows or Linux. Attach a compatible bootable ISO or disk image.
- VM Go's `.vmig` storage is not yet connected as a writable guest disk backend.
  The current adapter attaches `.iso` as CD-ROM and `.img`/`.bin` as temporary
  in-memory disks. A VMIG-to-v64 disk backend is still required for guest disk
  changes to be saved into VMIG.
- GitHub Pages is a static host. Multi-core execution may require cross-origin
  isolation headers (`COOP` and `COEP`); without them, use the emulator's
  single-thread/fallback mode.
- The workflow is manual so a full v64 build is not repeated on every site edit.
- The artifact expires after 14 days. Download it before it expires.

## Build prerequisites and upstream

The workflow uses Node.js 24.16, Rust with `wasm32-unknown-unknown`, Clang,
Make/build tools, and Java. It runs the upstream documented `make all` target.

- v64 source: https://github.com/speedyHKjournalist/v64
- v64 build documentation: https://github.com/speedyHKjournalist/v64#how-to-build-run-and-embed
- v64 x86-64 notes: https://github.com/speedyHKjournalist/v64/blob/master/docs/x86-64.md

The generated runtime is built from the upstream repository. Check its license
and third-party notices before redistributing the built files publicly.
