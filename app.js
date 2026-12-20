import { SparseBlockDevice, browserQuota, persistStorage } from "./storage-engine.js";
import { createAdapter } from "./vm-adapters.js";

const $ = id => document.getElementById(id);
const state = { vms: [], selected: null, page: "dashboard", snapshots: {}, history: [], historyIndex: -1, telemetry: {} };
const now = () => new Date().toLocaleString();
const defaults = [
  { id: crypto.randomUUID(), name: "Ubuntu Workstation", engine: "v86", os: "Linux", ramMB: 4096, diskMB: 65536, status: "stopped", bootImageName: "", engineStatus: "Demo telemetry — attach v86 runtime for real boot" },
  { id: crypto.randomUUID(), name: "Windows Sandbox", engine: "v64", os: "Windows", ramMB: 8192, diskMB: 32768, status: "stopped", bootImageName: "", engineStatus: "v64 x86-64 backend — runtime files required" }
];

function applyTheme(theme) {
  const next = theme === "light" ? "light" : "dark";
  document.body.dataset.theme = next;
  localStorage.setItem("vmgo-theme", next);
  const button = $("themeToggle");
  if (button) {
    button.textContent = next === "dark" ? "☼" : "☾";
    button.title = next === "dark" ? "Switch to light mode" : "Switch to dark mode";
    button.setAttribute("aria-label", button.title);
  }
  const settingsButton = $("themeToggleSettings");
  if (settingsButton) settingsButton.textContent = next === "dark" ? "Switch to light mode" : "Switch to dark mode";
}
function toggleTheme() {
  applyTheme(document.body.dataset.theme === "dark" ? "light" : "dark");
}

function persist() {
  const serializable = state.vms.map(({ bootImageFile, adapter, disk, ...vm }) => ({ ...vm, status: vm.status === "running" || vm.status === "paused" ? "stopped" : vm.status }));
  localStorage.setItem("vmgo-machines", JSON.stringify(serializable));
  localStorage.setItem("vmgo-snapshots", JSON.stringify(state.snapshots));
}
function load() {
  try { state.vms = JSON.parse(localStorage.getItem("vmgo-machines")) || defaults; } catch { state.vms = defaults; }
  if (!state.vms.length) state.vms = defaults;
  try { state.snapshots = JSON.parse(localStorage.getItem("vmgo-snapshots")) || {}; } catch { state.snapshots = {}; }
  state.vms.forEach(vm => {
    vm.status = "stopped"; // A browser reload never implies that a guest is still executing.
    vm.adapter = createAdapter(vm, callbacksFor(vm));
    vm.disk = new SparseBlockDevice(vm.id, vm.diskMB);
    state.snapshots[vm.id] ||= [];
  });
  state.selected = state.vms[0].id;
}
function selected() { return state.vms.find(v => v.id === state.selected) || state.vms[0]; }
function callbacksFor(vm) {
  return {
    screenContainer: $("v86Screen"),
    onState: status => { vm.status = status; persist(); render(); },
    onMessage: msg => { $("consoleHint").textContent = msg; }
  };
}
function openModal(title = "Create virtual machine", vm = null) {
  $("modalTitle").textContent = title;
  $("vmName").value = vm ? `${vm.name} Copy` : "New Virtual Machine";
  $("vmEngine").value = vm?.engine || "v86"; $("vmOs").value = vm?.os || "Linux";
  $("vmRam").value = vm?.ramMB || 4096; $("vmDisk").value = vm?.diskMB || 32768;
  $("vmIso").value = "";
  $("vmForm").dataset.clone = vm ? "true" : "false";
  $("modalBackdrop").hidden = false;
}
function closeModal() { $("modalBackdrop").hidden = true; }
function selectVm(id) { state.selected = id; state.page = "dashboard"; render(); }
function setPage(page) { state.page = page; render(); }
function addTab(id, title) {
  const tabs = $("tabs"); const existing = [...tabs.querySelectorAll(".tab")].find(t => t.dataset.tab === id);
  if (existing) existing.classList.add("active");
  else { const b = document.createElement("button"); b.className = "tab active"; b.dataset.tab = id; b.innerHTML = `▣ &nbsp;${escapeHtml(title)} <span>×</span>`; tabs.insertBefore(b, $("addTab")); }
  [...tabs.querySelectorAll(".tab")].forEach(t => { if (t.dataset.tab !== id) t.classList.remove("active"); });
  $("address").value = id === "dashboard" ? "vmgo://dashboard" : id === "settings" ? "vmgo://settings" : `vmgo://vm/${id}`;
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function openConsole(vm) { selectVm(vm.id); state.page = "console"; addTab(vm.id, vm.name); render(); }
function sparkline(id, values) {
  const w = 130, h = 29, max = Math.max(...values, 1);
  const pts = values.map((v,i) => `${i*w/(values.length-1)},${h-2-(v/max)*(h-6)}`).join(" ");
  $(id).innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="#8b82ff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
function render() {
  const vm = selected(); if (!vm) return;
  $("dashboardPage").hidden = state.page !== "dashboard"; $("settingsPage").hidden = state.page !== "settings"; $("consolePage").hidden = state.page !== "console";
  $("pageTitle").innerHTML = `${state.page === "settings" ? "Settings" : state.page === "console" ? "VM Console" : "Dashboard"} <span class="active-pill"><i class="dot green"></i> Local host</span>`;
  $("vmList").innerHTML = state.vms.map(v => `<div class="vm-item ${v.id===vm.id?"selected":""}" data-vm="${v.id}"><span class="vm-mini">▣</span>${escapeHtml(v.name)}<small>${v.status}</small></div>`).join("");
  $("vmCards").innerHTML = state.vms.map(v => `<div class="vm-card ${v.id===vm.id?"selected":""}" data-open="${v.id}"><span class="vm-avatar">▣</span><div><b>${escapeHtml(v.name)}</b><small>${v.os} · ${v.engine} · ${v.ramMB/1024} GB RAM</small></div><span class="state">● ${v.status}</span></div>`).join("");
  const running = state.vms.filter(v => v.status === "running").length;
  $("heroCpu").innerHTML = `${(12 + Math.random()*7).toFixed(1)}<span>%</span>`;
  $("heroRam").innerHTML = `${(state.vms.reduce((a,v)=>a+(v.status==="running"?v.ramMB:0),0)/1024).toFixed(1)}<span> / 16 GB</span>`;
  $("heroStorage").innerHTML = `${(state.vms.reduce((a,v)=>a+v.diskMB,0)/1024).toFixed(1)}<span> GB</span>`;
  $("heroState").innerHTML = `${running} <span>Running</span>`; $("vmCountLabel").textContent = `${state.vms.length} machines total`;
  $("inspectorVmName").textContent = vm.name; $("inspectorVmMeta").textContent = `${vm.os} · ${vm.engine} · ${vm.ramMB/1024} GB RAM`;
  $("inspectorStatus").textContent = vm.status[0].toUpperCase()+vm.status.slice(1);
  const cpu = vm.status === "running" ? 10+Math.random()*30 : 0, ram = vm.ramMB/16384*100;
  $("insCpu").textContent = `${cpu.toFixed(0)}%`; $("cpuBar").style.width = `${cpu}%`;
  $("insRam").textContent = `${(vm.ramMB/1024).toFixed(1)} / 16 GB`; $("ramBar").style.width = `${ram}%`;
  $("insIo").textContent = vm.status==="running" ? `${(Math.random()*5).toFixed(1)} MB/s` : "0 MB/s"; $("ioBar").style.width = `${vm.status==="running"?Math.random()*40:0}%`;
  $("insStorage").textContent = `${(vm.diskMB/1024).toFixed(1)} / 100 GB`; $("storageBar").style.width = `${vm.diskMB/1000}%`;
  $("cpuValue").textContent = `${cpu.toFixed(1)}%`; $("ramValue").textContent = `${(vm.ramMB/1024).toFixed(1)} GB`; $("storageValue").textContent = `${(vm.diskMB/1024).toFixed(1)} GB`;
  $("networkValue").textContent = `${(vm.status==="running"?Math.random()*3:0).toFixed(1)} MB/s`;
  ["cpuSpark","ramSpark","storageSpark","networkSpark"].forEach((id,i)=>sparkline(id,Array.from({length:14},()=>Math.random()*(i===1?100:70)+5)));
  $("toolsValue").textContent = vm.engine==="v64" ? ((window.V86 || window.V86Starter) ? "v64 loaded" : "Needs v64 build") : ((window.V86 || window.V86Starter) ? "Emulator loaded" : "Needs runtime");
  $("consoleName").textContent = vm.name; $("consoleEngine").textContent = `${vm.engine} · ${vm.engine==="v64"?"v64 · x86-64 PC emulator":"v86 · x86 emulator"}`;
  $("consoleStatus").textContent = vm.status; $("consoleOverlay").hidden = vm.status==="running" && vm.engine==="v86" && window.V86Starter;
  $("footerState").textContent = vm.status; $("footerRam").textContent = `${(vm.ramMB/1024).toFixed(1)} GB`; $("footerCpu").textContent = `${cpu.toFixed(0)}%`;
  $("snapshotList").innerHTML = state.snapshots[vm.id]?.length ? state.snapshots[vm.id].map(s=>`<div class="snapshot" title="${escapeHtml(s.note || "Metadata checkpoint")}"><b>${escapeHtml(s.name)}</b><small>${s.time}</small></div>`).join("") : '<div class="empty-snapshot">No snapshots yet</div>';
  $("quotaText").textContent = `${(vm.diskMB/1024).toFixed(1)} GB virtual capacity`; updateQuota();
}
async function updateQuota() {
  const q = await browserQuota();
  if (!q.supported) { $("quotaText").textContent = "Quota API unavailable"; $("quotaSub").textContent = "Browser storage estimate is not supported."; return; }
  $("quotaText").textContent = `${(q.usage/1073741824).toFixed(2)} GB used / ${(q.quota/1073741824).toFixed(1)} GB quota`;
  $("quotaSub").textContent = "Actual quota is browser/device managed; virtual disks are sparse.";
  $("quotaBar").style.width = `${q.quota?Math.min(100,q.usage/q.quota*100):0}%`;
}
async function action(kind) {
  const vm = selected(); if (!vm) return;
  if (kind==="start") await vm.adapter.start();
  if (kind==="pause") vm.adapter.pause();
  if (kind==="stop") vm.adapter.stop();
  if (kind==="snapshot") {
    const list = state.snapshots[vm.id] ||= [];
    list.unshift({name:`Checkpoint ${list.length+1}`,time:now(),status:vm.status,ramMB:vm.ramMB,diskMB:vm.diskMB, note:"Configuration checkpoint only; disk/RAM state is not captured."});
    render();
  }
  if (kind==="clone") openModal("Clone virtual machine",vm);
  if (kind==="delete") {
    if (state.vms.length <= 1) return alert("Keep at least one VM in VM Go.");
    if (!confirm(`Delete VM profile "${vm.name}" and its stored virtual disk blocks? This cannot be undone.`)) return;
    vm.adapter?.destroy?.();
    await vm.disk.clear();
    state.vms = state.vms.filter(item => item.id !== vm.id);
    delete state.snapshots[vm.id];
    state.selected = state.vms[0].id;
    state.page = "dashboard";
    persist(); render();
    return;
  }
  if (kind==="hardware") openModal("Hardware settings",vm);
  if (kind==="fullscreen") $("consolePage").requestFullscreen?.();
  if (kind==="mount") $("isoPicker").click();
  persist();
}
async function exportSelectedVmig() {
  const vm = selected();
  if (!vm) return;
  try {
    const blob = await vm.disk.exportVmig({ label: vm.name, guestOS: vm.os, architecture: vm.engine, virtualDiskMB: vm.diskMB });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${vm.name.replace(/[^a-z0-9_-]+/gi, "_")}.vmig`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    $("consoleHint").textContent = `Exported ${a.download} (${(blob.size / 1048576).toFixed(2)} MB, sparse VMIG).`;
  } catch (error) { alert(`VMIG export failed: ${error.message}`); }
}

async function importSelectedVmig(file) {
  const vm = selected();
  if (!vm || !file) return;
  if (!confirm(`Replace all disk contents for "${vm.name}" with ${file.name}?`)) return;
  try {
    vm.adapter?.stop?.();
    const result = await vm.disk.importVmig(file);
    vm.diskMB = Math.ceil(result.sizeBytes / 1048576);
    $("vmDisk").value = vm.diskMB;
    vm.status = "stopped";
    persist(); render();
    $("consoleHint").textContent = `Imported ${file.name}: ${(result.sizeBytes / 1073741824).toFixed(2)} GiB, ${result.allocatedBlocks} allocated blocks.`;
  } catch (error) { alert(`VMIG import failed: ${error.message}`); }
}

$("vmForm").addEventListener("submit", async e => {
  e.preventDefault();
  const name = $("vmName").value.trim(), ramMB = Number($("vmRam").value), diskMB = Number($("vmDisk").value);
  if (!name || ramMB < 128 || ramMB > 16384 || diskMB < 64 || diskMB > 100000) return alert("Check machine name, RAM (128–16384 MB) and drive size (64–100000 MB).");
  if ($("vmEngine").value === "v86" && (ramMB & (ramMB - 1)) !== 0) return alert("The v86 engine requires RAM to be a power of two (128, 256, 512, 1024, 2048, 4096, 8192 or 16384 MB).");
  const editing = $("modalTitle").textContent === "Hardware settings";
  const clone = $("vmForm").dataset.clone === "true";
  let vm = editing ? selected() : null;
  if (vm) {
    const nextEngine = $("vmEngine").value;
    vm.adapter?.destroy?.();
    vm.ramMB=ramMB; vm.diskMB=diskMB; vm.name=name; vm.engine=nextEngine; vm.os=$("vmOs").value;
    vm.disk=new SparseBlockDevice(vm.id,diskMB);
    vm.adapter=createAdapter(vm,callbacksFor(vm));
    vm.status="stopped";
  }
  else {
    vm = {id:crypto.randomUUID(),name,engine:$("vmEngine").value,os:$("vmOs").value,ramMB,diskMB,status:"stopped",engineStatus:"Not started"};
    if (clone) { const source=selected(); vm.bootImageName=source.bootImageName; }
    vm.disk = new SparseBlockDevice(vm.id,diskMB); vm.adapter=createAdapter(vm,callbacksFor(vm)); state.vms.push(vm); state.snapshots[vm.id]=[];
  }
  const file=$("vmIso").files[0]; if(file) { vm.bootImageFile=file; vm.bootImageName=file.name; await vm.adapter.mount(file); }
  closeModal(); state.selected=vm.id; persist(); render();
});
$("vmIso").addEventListener("change",()=>{});
$("isoPicker").addEventListener("change", async e=>{const f=e.target.files[0];if(f){selected().bootImageFile=f;selected().bootImageName=f.name;await selected().adapter.mount(f);$("consoleHint").textContent=`Mounted ${f.name}`;}});
$("modalClose").onclick=$("cancelModal").onclick=closeModal;
["newVmSide","newVmMain","addTab"].forEach(id=>$(id).onclick=()=>openModal());
$("playBtn").onclick=$("insPlay").onclick=$("consoleStart").onclick=()=>action("start");
$("pauseBtn").onclick=$("insPause").onclick=()=>action("pause");
$("stopBtn").onclick=$("insStop").onclick=()=>action("stop");
["snapshotTop","snapshotAction","takeSnapshotMini"].forEach(id=>$(id).onclick=()=>action("snapshot"));
["settingsTop","hardwareAction","insHardware"].forEach(id=>$(id).onclick=()=>action("hardware"));
$("cloneAction").onclick=()=>action("clone"); $("fullscreenAction").onclick=()=>action("fullscreen"); $("mountAction").onclick=()=>action("mount");
$("exportVmig").onclick=exportSelectedVmig;
$("deleteVm").onclick=()=>action("delete");
$("importVmig").onclick=()=>$("vmigPicker").click();
$("vmigPicker").addEventListener("change", async e=>{const file=e.target.files?.[0]; if(file) await importSelectedVmig(file); e.target.value="";});
$("collapseSide").onclick=()=>document.body.classList.toggle("sidebar-collapsed");
$("collapseInspector").onclick=()=>document.body.classList.toggle("inspector-collapsed");
$("tabs").addEventListener("click",e=>{
  const tab=e.target.closest(".tab"); if(!tab)return;
  if(e.target.tagName==="SPAN" && tab.dataset.tab!=="dashboard" && tab.dataset.tab!=="settings"){tab.remove();setPage("dashboard");addTab("dashboard","Dashboard");return;}
  const id=tab.dataset.tab;
  if(id==="dashboard"||id==="settings")setPage(id);else if(state.vms.some(v=>v.id===id))openConsole(selectedById(id));
  addTab(id,tab.textContent.replace("×","").trim());
});
function selectedById(id){return state.vms.find(v=>v.id===id)||selected();}
$("vmList").addEventListener("click",e=>{const item=e.target.closest("[data-vm]");if(item){selectVm(item.dataset.vm);}});
$("vmCards").addEventListener("click",e=>{const item=e.target.closest("[data-open]");if(item)openConsole(selectedById(item.dataset.open));});
document.querySelectorAll("[data-page]").forEach(el=>el.onclick=()=>setPage(el.dataset.page));
$("reloadBtn").onclick=()=>render(); $("backBtn").onclick=()=>setPage("dashboard"); $("forwardBtn").onclick=()=>setPage("settings");
$("address").addEventListener("keydown",e=>{if(e.key==="Enter"){const v=e.target.value;if(v.endsWith("settings"))setPage("settings");else setPage("dashboard");}});
$("addTab").onclick=()=>openModal();
$("vmEngine").addEventListener("change",e=>{if(e.target.value==="v64")$("vmRam").max=16384;});
window.addEventListener("beforeunload",persist);
$("themeToggle").addEventListener("click", toggleTheme);
$("themeToggleSettings").addEventListener("click", toggleTheme);
applyTheme(localStorage.getItem("vmgo-theme") || "dark");
load(); persist(); render(); addTab("dashboard","Dashboard");
persistStorage().then(ok=>{if(ok)$("quotaSub").textContent="Persistent browser storage granted. Sparse disks allocate chunks on demand.";});
// AutoSave checkpoint: VM profiles and snapshot metadata are persisted once per second.
 // Guest disk blocks are committed to IndexedDB by SparseBlockDevice.write() as each
 // write completes; this timer is a profile checkpoint, not a claim of live guest RAM capture.
setInterval(()=>{
  try {
    persist();
    const status = $("autosaveStatus");
    if (status) status.textContent = `AutoSave: saved ${new Date().toLocaleTimeString()}`;
  } catch (error) {
    const status = $("autosaveStatus");
    if (status) { status.textContent = "AutoSave: error"; status.title = error.message; }
  }
},1000);
setInterval(()=>{if(state.page==="dashboard")render();},2500);
