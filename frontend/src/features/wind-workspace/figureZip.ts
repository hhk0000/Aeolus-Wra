// ZIP32, UTF-8 filenames, stored PNG entries (already compressed).
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});
export function figureZip(
  files: { name: string; bytes: Uint8Array<ArrayBuffer> }[],
) {
  if (!files.length) throw Error("所选成果没有可下载的图表。");
  if (files.length >= 65535) throw Error("请分批下载。");
  const parts: BlobPart[] = [],
    directory: BlobPart[] = [];
  let offset = 0,
    size = 0;
  for (const file of files) {
    const name = new TextEncoder().encode(file.name);
    if (name.length > 65535) throw Error("图表名称过长。");
    const data = file.bytes;
    let crc = 0xffffffff;
    for (const byte of data) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 0x800, true);
    header.setUint16(12, 33, true);
    header.setUint32(14, ~crc, true);
    header.setUint32(18, data.length, true);
    header.setUint32(22, data.length, true);
    header.setUint16(26, name.length, true);
    parts.push(header.buffer, name, data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    new Uint8Array(entry.buffer, 6, 26).set(new Uint8Array(header.buffer, 4));
    entry.setUint32(42, offset, true);
    directory.push(entry.buffer, name);
    offset += 30 + name.length + data.length;
    size += 46 + name.length;
    if (offset + size >= 0xffffffff) throw Error("文件过大，请分批下载。");
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, end.buffer], {
    type: "application/zip",
  });
}
