/*
 * VM Go execution adapters.
 * A VM is only marked running after an emulator backend has actually started.
 * v86 is an x86 emulator, not a native hypervisor; v64 remains an explicit
 * adapter interface until a genuine 64-bit emulator is supplied.
 */
export class BaseAdapter {
  constructor(vm, callbacks = {}) {
    this.vm = vm;
    this.callbacks = callbacks;
    this.state = "stopped";
  }
  report(message) { this.callbacks.onMessage?.(message); }
  setState(status) {
    this.state = status;
    this.callbacks.onState?.(status);
  }
  async start() { throw new Error("No execution backend is configured for this VM."); }
  pause() { this.setState("paused"); }
  stop() { this.setState("stopped"); }
  async mount(file) { this.vm.bootImageName = file.name; }
  destroy() {}
}

export class V86Adapter extends BaseAdapter {
  async start() {
    const Emulator = window.V86 || window.V86Starter;
    if (!Emulator) {
      this.vm.engineStatus = "v86 runtime not installed";
      this.report("Cannot start: v86 runtime is missing. Add libv86.js, v86.wasm, SeaBIOS and VGA BIOS under vendor/.");
      return false;
    }
    try {
      if (!this.instance) {
        const config = {
          wasm_path: this.vm.v86Config?.wasm_path || "vendor/v86.wasm",
          memory_size: this.vm.ramMB * 1024 * 1024,
          vga_memory_size: 8 * 1024 * 1024,
          screen_container: this.callbacks.screenContainer,
          bios: { url: this.vm.v86Config?.bios || "vendor/seabios.bin" },
          vga_bios: { url: this.vm.v86Config?.vgaBios || "vendor/vgabios.bin" },
          autostart: false
        };
        if (this.vm.bootImageFile) config.cdrom = { buffer: await this.vm.bootImageFile.arrayBuffer() };
        this.callbacks.screenContainer?.replaceChildren(
          Object.assign(document.createElement("div"), { style: "white-space: pre; font: 14px monospace; line-height: 14px" }),
          Object.assign(document.createElement("canvas"), { hidden: true })
        );
        this.instance = new Emulator(config);
        await new Promise((resolve, reject) => {
          let settled = false;
          const finish = (fn, value) => { if (!settled) { settled = true; clearTimeout(timer); fn(value); } };
          const timer = setTimeout(() => finish(reject, new Error("v86 initialization timed out. Check the vendor BIOS/WASM files.")), 30000);
          this.instance.add_listener("emulator-ready", () => finish(resolve));
          this.instance.add_listener("emulator-started", () => finish(resolve));
        });
      }
      this.instance.run();
      this.vm.engineStatus = "v86 x86 emulator active";
      this.setState("running");
      this.report("v86 emulator started. Guest display and input depend on the supplied runtime build.");
      return true;
    } catch (error) {
      this.vm.engineStatus = "v86 failed to initialize";
      this.report(`v86 could not start: ${error.message}`);
      this.instance?.stop?.();
      return false;
    }
  }
  pause() {
    if (!this.instance) return this.report("The x86 emulator is not running.");
    this.instance.stop();
    this.setState("paused");
  }
  stop() {
    this.instance?.stop?.();
    this.setState("stopped");
  }
  destroy() {
    this.instance?.destroy?.();
    this.instance = null;
    this.setState("stopped");
  }
}

export class V64Adapter extends BaseAdapter {
  constructor(vm, callbacks) {
    super(vm, callbacks);
    this.vm.engineStatus = "v64 x86-64 emulator ready to load";
  }

  async loadRuntime() {
    if (window.V86 || window.V86Starter) return window.V86 || window.V86Starter;
    // The v64 project retains the V86 JavaScript API name. Its optimized build
    // exports the same constructor from build/libv86.mjs.
    try {
      const module = await import("./vendor/v64/build/libv86.mjs");
      const Emulator = module.V86 || module.default || window.V86;
      if (Emulator) return Emulator;
    } catch (error) {
      this.report(`Could not load vendor/v64/build/libv86.mjs: ${error.message}`);
    }
    throw new Error("v64 runtime is missing. Clone speedyHKjournalist/v64 into vendor/v64 and build it with make all.");
  }

  async start() {
    try {
      const Emulator = await this.loadRuntime();
      if (!this.instance) {
        const MiB = 1024 * 1024;
        const requested = Math.max(128, Number(this.vm.ramMB) || 2048) * MiB;
        // WebAssembly's normal memory is capped at 4 GiB; v64's extended
        // memory option supplies the additional guest physical memory.
        // v64's wasm32 memory_size must be a power of two and is capped
        // below 2 GiB. Additional x86-64 RAM is mapped through its extended
        // memory facility in 2 MiB increments.
        const baseMemory = Math.min(requested, 1024 * MiB);
        const extendedMemory = requested - baseMemory;
        if (extendedMemory % (2 * MiB) !== 0) {
          throw new Error("Extended RAM must be allocated in 2 MiB increments. Choose a RAM size in 128 MiB steps.");
        }
        const config = {
          wasm_path: "vendor/v64/build/v86.wasm",
          memory_size: baseMemory,
          extended_memory_size: extendedMemory,
          cpu_type: "x86_64",
          cpu_cores: Math.max(1, Math.min(8, Number(this.vm.cpuCores) || 2)),
          machine_type: "q35",
          acpi: true,
          graphics_adapter: "bochs_vga",
          vram_size: 8 * MiB,
          screen_container: this.callbacks.screenContainer,
          bios: { url: "vendor/v64/bios/seabios.bin" },
          vga_bios: { url: "vendor/v64/bios/vgabios.bin" },
          autostart: false
        };
        if (this.vm.bootImageFile) {
          const file = this.vm.bootImageFile;
          const buffer = await file.arrayBuffer();
          if (/\.iso$/i.test(file.name)) config.cdrom = { buffer };
          else if (/\.(img|bin)$/i.test(file.name)) {
            config.hda = { buffer };
            this.report("Attached IMG as a temporary in-memory hard disk. VMIG disk attachment is a separate integration step.");
          } else {
            throw new Error("v64 boot media must be an .iso, .img or .bin file.");
          }
        }
        this.callbacks.screenContainer?.replaceChildren(
          Object.assign(document.createElement("div"), { style: "white-space: pre; font: 14px monospace; line-height: 14px" }),
          Object.assign(document.createElement("canvas"), { hidden: true })
        );
        this.instance = new Emulator(config);
        await new Promise((resolve, reject) => {
          let settled = false;
          const finish = (fn, value) => { if (settled) return; settled = true; clearTimeout(timer); fn(value); };
          const timer = setTimeout(() => finish(reject, new Error("v64 initialization timed out. Check v64 WASM and BIOS assets.")), 60000);
          this.instance.add_listener("emulator-ready", () => finish(resolve));
          this.instance.add_listener("emulator-started", () => finish(resolve));
        });
      }
      this.instance.run();
      this.vm.engineStatus = "v64 x86-64 emulator running";
      this.setState("running");
      this.report("v64 started with x86-64 CPU, Q35 machine and ACPI. Guest disk writes are not yet bridged to VMIG.");
      return true;
    } catch (error) {
      this.vm.engineStatus = "v64 failed to start";
      this.report(`v64 could not start: ${error.message}`);
      this.instance?.stop?.();
      return false;
    }
  }

  pause() {
    if (!this.instance) return this.report("The v64 emulator is not running.");
    this.instance.stop();
    this.setState("paused");
  }

  stop() {
    this.instance?.stop?.();
    this.setState("stopped");
  }

  destroy() {
    this.instance?.stop?.();
    this.instance?.destroy?.();
    this.instance = null;
    this.setState("stopped");
  }
}

export function createAdapter(vm, callbacks) {
  return vm.engine === "v64" ? new V64Adapter(vm, callbacks) : new V86Adapter(vm, callbacks);
}
