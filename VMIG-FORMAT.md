# VMIG disk image format

**Name:** VM Go Image  
**Extension:** `.vmig`  
**MIME type:** `application/x-vmig`  
**Current version:** 1  
**Byte order:** Little-endian  
**Block size:** 1 MiB (1,048,576 bytes)

VMIG is VM Go's native sparse virtual-disk container. It stores only allocated blocks; an absent block reads as zero. The virtual capacity is independent of the physical file length.

## Version 1 layout

The file is a 64-byte fixed header, a UTF-8 JSON metadata section, then zero or more sparse block records.

### Fixed header (64 bytes)

| Offset | Size | Type | Meaning |
|---:|---:|---|---|
| 0 | 4 | bytes | ASCII magic `VMIG` |
| 4 | 2 | uint16 | Format version (`1`) |
| 6 | 2 | uint16 | Header size (`64`) |
| 8 | 4 | uint32 | Block size (`1048576`) |
| 12 | 4 | uint32 | Flags; bit 0 means sparse records |
| 16 | 8 | uint64 | Virtual disk capacity in bytes |
| 24 | 4 | uint32 | Number of block records |
| 28 | 4 | uint32 | Metadata JSON byte length |
| 32 | 8 | uint64 | Creation time, Unix milliseconds |
| 40 | 24 | bytes | Reserved; write zeroes |

### Metadata

Immediately after the header is `metadataLength` bytes of UTF-8 JSON. The current application writes fields such as `label`, `diskId`, `guestOS`, `architecture`, `virtualDiskMB`, and `createdAt`. Readers should ignore unknown JSON fields.

### Sparse block record

Each record is:

| Size | Type | Meaning |
|---:|---|---|
| 4 | uint32 | Zero-based block number |
| 4 | uint32 | Payload length |
| variable | bytes | Block payload |

Records are sorted by block number. Every full block has a payload of 1 MiB. The final block may be shorter when the virtual capacity is not an exact multiple of 1 MiB. Block numbers must be unique and within the virtual capacity. Unlisted blocks are all zeroes.

## Compatibility and safety

- Version 1 readers must reject unknown versions, invalid geometry, duplicate/out-of-range blocks, truncated payloads, and unexpected trailing bytes.
- The current VM Go implementation accepts virtual capacities from 64 MiB through 100,000 MiB.
- VMIG is a disk container, not a complete VM bundle: RAM contents, CPU state, snapshots, firmware, and ISO boot media are not embedded.
- A `.vmig` file is not a VHD/VHDX or raw `.img` file. Conversion requires translating its sparse block map and payloads.
