// ══════════════════════════════════════════════════════════════
// STORED-ZIP WRITER
//
// window.makeStoredZip(files) -> Blob (application/zip)
//   files: Array<{ name: string, data: Uint8Array }>
//
// Builds a zip in memory with no compression (method 0, "stored"), which is
// all the admin "download reports" flow needs: the entries are PDFs, already
// compressed. File names are UTF-8 (general-purpose flag bit 11). No ZIP64,
// so the total must stay under 4 GB and 65,535 entries. Callers pass about
// 200 files of roughly 400 KB.
// ══════════════════════════════════════════════════════════════
(function (root) {
  'use strict';

  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function makeStoredZip(files) {
    var enc = new TextEncoder();
    var now = new Date();
    var dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    var dosDate = (Math.max(0, now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

    var parts = [];
    var central = [];
    var offset = 0;
    var centralSize = 0;

    files.forEach(function (f) {
      var name = enc.encode(f.name);
      var data = f.data;
      var crc = crc32(data);

      var lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);        // version needed
      lh.setUint16(6, 0x0800, true);    // flags: bit 11 = UTF-8 names
      lh.setUint16(8, 0, true);         // method 0 = stored
      lh.setUint16(10, dosTime, true);
      lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true);
      lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true);
      lh.setUint16(28, 0, true);        // extra length
      parts.push(new Uint8Array(lh.buffer), name, data);

      var ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);        // version made by
      ch.setUint16(6, 20, true);        // version needed
      ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, dosTime, true);
      ch.setUint16(14, dosDate, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true);
      ch.setUint32(24, data.length, true);
      ch.setUint16(28, name.length, true);
      // 30 extra, 32 comment, 34 disk, 36 internal attrs, 38 external attrs: 0
      ch.setUint32(42, offset, true);   // local header offset
      central.push(new Uint8Array(ch.buffer), name);

      offset += 30 + name.length + data.length;
      centralSize += 46 + name.length;
    });

    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);

    return new Blob(parts.concat(central, [new Uint8Array(end.buffer)]), { type: 'application/zip' });
  }

  root.makeStoredZip = makeStoredZip;
  if (typeof module !== 'undefined' && module.exports) module.exports = { makeStoredZip: makeStoredZip };
})(typeof window !== 'undefined' ? window : this);
