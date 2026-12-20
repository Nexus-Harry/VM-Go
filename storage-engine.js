const DB_NAME = "vm-go-blockstore";
const DB_VERSION = 1;
export const VMIG_CHUNK_SIZE = 1024 * 1024;
const VMIG_HEADER_SIZE = 64;
const VMIG_VERSION = 1;
const MAX_DISK_MB = 100000;

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("chunks")) {
        const store = db.createObjectStore("chunks", { keyPath: "key" });
        store.createIndex("diskId", "diskId", { unique: false });
      }
      if (!db.objectStoreNames.contains("disks")) db.createObjectStore("disks", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
const txDone = tx => new Promise((resolve, reject) => {
  tx.oncomplete = resolve;
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error || new Error("Storage transaction aborted"));
});

/** Sparse 1 MiB block device. Its portable on-disk interchange format is VMIG. */
export class SparseBlockDevice {
  constructor(id, sizeMB) {
    this.id = id;
    this.sizeBytes = Math.max(64, Math.min(MAX_DISK_MB, Number(sizeMB) || 64)) * 1024 * 1024;
    this.chunkSize = VMIG_CHUNK_SIZE;
  }

  async write(offset, input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + bytes.length > this.sizeBytes) {
      throw new RangeError("Write outside virtual disk");
    }
    if (!bytes.length) return;
    const db = await openDb();
    try {
      let consumed = 0;
      while (consumed < bytes.length) {
        const absolute = offset + consumed;
        const chunkNo = Math.floor(absolute / this.chunkSize);
        const within = absolute % this.chunkSize;
        const amount = Math.min(bytes.length - consumed, this.chunkSize - within);
        const tx = db.transaction("chunks", "readwrite");
        const done = txDone(tx);
        const store = tx.objectStore("chunks");
        const key = `${this.id}:${chunkNo}`;
        const existing = await new Promise((resolve, reject) => {
          const req = store.get(key);
          req.onsuccess = () => resolve(req.result?.data || null);
          req.onerror = () => reject(req.error);
        });
        const chunk = existing ? new Uint8Array(existing) : new Uint8Array(this.chunkSize);
        chunk.set(bytes.subarray(consumed, consumed + amount), within);
        store.put({ key, diskId: this.id, chunkNo, data: chunk.buffer });
        await done;
        consumed += amount;
      }
    } finally { db.close(); }
  }

  async read(offset, length) {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > this.sizeBytes) {
      throw new RangeError("Read outside virtual disk");
    }
    const out = new Uint8Array(length);
    if (!length) return out;
    const db = await openDb();
    try {
      let consumed = 0;
      while (consumed < length) {
        const absolute = offset + consumed;
        const chunkNo = Math.floor(absolute / this.chunkSize);
        const within = absolute % this.chunkSize;
        const amount = Math.min(length - consumed, this.chunkSize - within);
        const tx = db.transaction("chunks", "readonly");
        const record = await new Promise((resolve, reject) => {
          const req = tx.objectStore("chunks").get(`${this.id}:${chunkNo}`);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => reject(req.error);
        });
        if (record) out.set(new Uint8Array(record.data).subarray(within, within + amount), consumed);
        consumed += amount;
      }
      return out;
    } finally { db.close(); }
  }

  async allocatedChunks() {
    const db = await openDb();
    try {
      const tx = db.transaction("chunks", "readonly");
      const records = await new Promise((resolve, reject) => {
        const req = tx.objectStore("chunks").index("diskId").getAll(IDBKeyRange.only(this.id));
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      return records.sort((a, b) => a.chunkNo - b.chunkNo);
    } finally { db.close(); }
  }

  async allocatedBytes() {
    return (await this.allocatedChunks()).length * this.chunkSize;
  }

  async clear() {
    const db = await openDb();
    try {
      const tx = db.transaction("chunks", "readwrite");
      const done = txDone(tx);
      const index = tx.objectStore("chunks").index("diskId");
      const request = index.openKeyCursor(IDBKeyRange.only(this.id));
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) { cursor.delete(); cursor.continue(); }
      };
      await done;
    } finally { db.close(); }
  }

  /** Export a sparse VMIG v1 file. Unwritten zero blocks take no space in the file. */
  async exportVmig(metadata = {}) {
    const records = (await this.allocatedChunks()).filter(record => record.chunkNo < Math.ceil(this.sizeBytes / this.chunkSize));
    const safeMetadata = {
      ...metadata,
      format: "VMIG",
      formatVersion: VMIG_VERSION,
      diskId: this.id,
      label: String(metadata.label || "VM Go virtual disk"),
      createdAt: new Date().toISOString()
    };
    const metaBytes = new TextEncoder().encode(JSON.stringify(safeMetadata));
    const header = new ArrayBuffer(VMIG_HEADER_SIZE);
    const view = new DataView(header);
    new Uint8Array(header, 0, 4).set([0x56, 0x4d, 0x49, 0x47]); // VMIG
    view.setUint16(4, VMIG_VERSION, true);
    view.setUint16(6, VMIG_HEADER_SIZE, true);
    view.setUint32(8, this.chunkSize, true);
    view.setUint32(12, 1, true); // flag bit 0: sparse block records
    view.setBigUint64(16, BigInt(this.sizeBytes), true);
    view.setUint32(24, records.length, true);
    view.setUint32(28, metaBytes.length, true);
    view.setBigUint64(32, BigInt(Date.now()), true);
    const parts = [header, metaBytes];
    for (const record of records) {
      const data = new Uint8Array(record.data);
      const blockHeader = new ArrayBuffer(8);
      const blockView = new DataView(blockHeader);
      blockView.setUint32(0, record.chunkNo, true);
      const validLength = Math.min(this.chunkSize, this.sizeBytes - record.chunkNo * this.chunkSize);
      blockView.setUint32(4, validLength, true);
      parts.push(blockHeader, data.subarray(0, validLength));
    }
    return new Blob(parts, { type: "application/x-vmig" });
  }

  /** Import and validate a VMIG v1 file, replacing this virtual disk's contents. */
  async importVmig(file) {
    if (!(file instanceof Blob) || file.size < VMIG_HEADER_SIZE) throw new Error("This is not a valid VMIG disk file.");
    const headerBuffer = await file.slice(0, VMIG_HEADER_SIZE).arrayBuffer();
    const headerBytes = new Uint8Array(headerBuffer);
    const view = new DataView(headerBuffer);
    if (headerBytes[0] !== 0x56 || headerBytes[1] !== 0x4d || headerBytes[2] !== 0x49 || headerBytes[3] !== 0x47) throw new Error("Invalid VMIG signature.");
    const version = view.getUint16(4, true);
    const headerSize = view.getUint16(6, true);
    const chunkSize = view.getUint32(8, true);
    const flags = view.getUint32(12, true);
    const virtualSize = Number(view.getBigUint64(16, true));
    const blockCount = view.getUint32(24, true);
    const metadataLength = view.getUint32(28, true);
    if (version !== VMIG_VERSION || headerSize !== VMIG_HEADER_SIZE) throw new Error(`Unsupported VMIG version/header: ${version}/${headerSize}.`);
    if ((flags & 1) === 0) throw new Error("VMIG v1 sparse-block flag is missing.");
    if (chunkSize !== this.chunkSize || !Number.isSafeInteger(virtualSize) || virtualSize < 64 * 1024 * 1024 || virtualSize > MAX_DISK_MB * 1024 * 1024) {
      throw new Error("VMIG disk geometry is unsupported (expected 1 MiB blocks and a 64 MB–100 GB disk).");
    }
    if (metadataLength > 1024 * 1024 || VMIG_HEADER_SIZE + metadataLength > file.size) throw new Error("VMIG metadata length is invalid.");
    let metadata = {};
    try {
      const metadataBuffer = await file.slice(VMIG_HEADER_SIZE, VMIG_HEADER_SIZE + metadataLength).arrayBuffer();
      metadata = JSON.parse(new TextDecoder().decode(metadataBuffer));
    } catch { throw new Error("VMIG metadata is damaged."); }

    // First pass validates the complete block table without loading the disk into RAM.
    let cursor = headerSize + metadataLength;
    const blockRecords = [];
    const seen = new Set();
    const maxBlocks = Math.ceil(virtualSize / this.chunkSize);
    if (blockCount > maxBlocks) throw new Error("VMIG block count exceeds disk capacity.");
    for (let i = 0; i < blockCount; i++) {
      if (cursor + 8 > file.size) throw new Error("VMIG block table is truncated.");
      const blockHeader = await file.slice(cursor, cursor + 8).arrayBuffer();
      const blockView = new DataView(blockHeader);
      const blockNo = blockView.getUint32(0, true);
      const length = blockView.getUint32(4, true);
      cursor += 8;
      const expectedLength = Math.min(this.chunkSize, virtualSize - blockNo * this.chunkSize);
      if (blockNo >= maxBlocks || seen.has(blockNo) || length !== expectedLength || cursor + length > file.size) {
        throw new Error("VMIG contains a duplicate, invalid or truncated block.");
      }
      seen.add(blockNo);
      blockRecords.push({ blockNo, offset: cursor, length });
      cursor += length;
    }
    if (cursor !== file.size) throw new Error("VMIG has unexpected trailing data.");

    // Second pass writes one block at a time, so large sparse images are not copied into RAM.
    await this.clear();
    this.sizeBytes = virtualSize;
    for (const record of blockRecords) {
      const blockData = new Uint8Array(await file.slice(record.offset, record.offset + record.length).arrayBuffer());
      await this.write(record.blockNo * this.chunkSize, blockData);
    }
    return { metadata, sizeBytes: virtualSize, allocatedBlocks: blockRecords.length };
  }
}

export async function browserQuota() {
  if (!navigator.storage?.estimate) return { usage: 0, quota: 0, supported: false };
  const { usage = 0, quota = 0 } = await navigator.storage.estimate();
  return { usage, quota, supported: true };
}
export async function persistStorage() {
  try { return await navigator.storage?.persist?.() ?? false; } catch { return false; }
}
