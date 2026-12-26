'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const QR = require('../app/js/qrcode');

const { GF_EXP, gfMul, computeFormatBits, drawFunctionPatterns } = QR._internals;

// BCH(15,5) syndrome check over GF(2) after removing 0x5412 mask
function decodeAndVerifyFormat(modules, size) {
  let raw1 = 0;
  for (let i = 0; i <= 5; i += 1) raw1 |= (modules[i][8] ? 1 : 0) << i;
  raw1 |= (modules[7][8] ? 1 : 0) << 6;
  raw1 |= (modules[8][8] ? 1 : 0) << 7;
  raw1 |= (modules[8][7] ? 1 : 0) << 8;
  for (let j = 9; j < 15; j += 1) raw1 |= (modules[8][14 - j] ? 1 : 0) << j;

  let raw2 = 0;
  for (let k = 0; k < 8; k += 1) raw2 |= (modules[8][size - 1 - k] ? 1 : 0) << k;
  for (let m = 8; m < 15; m += 1) raw2 |= (modules[size - 15 + m][8] ? 1 : 0) << m;

  assert.equal(raw1, raw2, 'both format info copies must match');
  const unmasked = raw1 ^ 0x5412;
  let rem = unmasked;
  for (let b = 14; b >= 10; b -= 1) {
    if ((rem >>> b) & 1) rem ^= 0x537 << (b - 10);
  }
  assert.equal(rem, 0, 'BCH(15,5) syndrome must be zero');
  const ecBits = (unmasked >>> 13) & 0x3;
  const maskId = (unmasked >>> 10) & 0x7;
  return { ecBits, maskId };
}

function maskBit(maskId, r, c) {
  switch (maskId) {
    case 0: return ((r + c) % 2) === 0;
    case 1: return (r % 2) === 0;
    case 2: return (c % 3) === 0;
    case 3: return ((r + c) % 3) === 0;
    case 4: return ((Math.floor(r / 2) + Math.floor(c / 3)) % 2) === 0;
    case 5: return (((r * c) % 2) + ((r * c) % 3)) === 0;
    case 6: return ((((r * c) % 2) + ((r * c) % 3)) % 2) === 0;
    case 7: return ((((r + c) % 2) + ((r * c) % 3)) % 2) === 0;
    default: throw new Error('bad mask');
  }
}

function readInterleavedCodewords(qr) {
  const spec = QR.VERSION_SPECS[qr.version];
  const base = drawFunctionPatterns(spec);
  const bits = [];
  let upward = true;
  for (let right = qr.size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < qr.size; step += 1) {
      const r = upward ? (qr.size - 1 - step) : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = right - dx;
        if (!base.isFunc[r][c]) {
          const v = qr.modules[r][c] !== maskBit(qr.mask, r, c);
          bits.push(v ? 1 : 0);
        }
      }
    }
    upward = !upward;
  }
  const totalBytes = spec.blocks * (spec.dataPerBlock + spec.ecPerBlock);
  const bytes = [];
  for (let i = 0; i < totalBytes; i += 1) {
    let val = 0;
    for (let k = 0; k < 8; k += 1) val = (val << 1) | bits[i * 8 + k];
    bytes.push(val);
  }
  // De-interleave blocks
  const blocks = [];
  for (let b = 0; b < spec.blocks; b += 1) blocks.push({ data: [], ec: [] });
  let idx = 0;
  for (let d = 0; d < spec.dataPerBlock; d += 1) {
    for (let b = 0; b < spec.blocks; b += 1) blocks[b].data.push(bytes[idx++]);
  }
  for (let e = 0; e < spec.ecPerBlock; e += 1) {
    for (let b = 0; b < spec.blocks; b += 1) blocks[b].ec.push(bytes[idx++]);
  }
  return { spec, blocks };
}

function evalPolyGf256(coeffs, x) {
  let acc = 0;
  for (let i = 0; i < coeffs.length; i += 1) {
    acc = gfMul(acc, x) ^ coeffs[i];
  }
  return acc;
}

function assertValidRsAndDecode(qr, expectedText) {
  const fmt = decodeAndVerifyFormat(qr.modules, qr.size);
  assert.equal(fmt.ecBits, 0, 'EC level must be M (00)');
  assert.equal(fmt.maskId, qr.mask);

  const { spec, blocks } = readInterleavedCodewords(qr);
  // Every RS block codeword polynomial must evaluate to 0 at alpha^0 .. alpha^(ec-1)
  for (let b = 0; b < blocks.length; b += 1) {
    const full = blocks[b].data.concat(blocks[b].ec);
    for (let rootIdx = 0; rootIdx < spec.ecPerBlock; rootIdx += 1) {
      assert.equal(
        evalPolyGf256(full, GF_EXP[rootIdx]),
        0,
        `RS syndrome nonzero at block ${b}, root ${rootIdx}`
      );
    }
  }
  // Reconstruct original Byte-mode payload
  const stream = [];
  for (const blk of blocks) {
    for (const byte of blk.data) {
      for (let bit = 7; bit >= 0; bit -= 1) stream.push((byte >>> bit) & 1);
    }
  }
  const readBits = (pos, n) => {
    let v = 0;
    for (let i = 0; i < n; i += 1) v = (v << 1) | stream[pos + i];
    return v;
  };
  assert.equal(readBits(0, 4), 0x4, 'mode must be Byte (0100)');
  const len = readBits(4, 8);
  const decoded = [];
  for (let i = 0; i < len; i += 1) decoded.push(readBits(12 + i * 8, 8));
  assert.equal(Buffer.from(decoded).toString('utf8'), expectedText);
}

test('produces expected matrix sizes for versions 1 through 6', () => {
  const cases = [
    ['a'.repeat(14), 1, 21],
    ['a'.repeat(26), 2, 25],
    ['a'.repeat(42), 3, 29],
    ['a'.repeat(62), 4, 33],
    ['a'.repeat(84), 5, 37],
    ['a'.repeat(106), 6, 41],
  ];
  for (const [str, ver, sz] of cases) {
    const qr = QR.encode(str);
    assert.equal(qr.version, ver);
    assert.equal(qr.size, sz);
    assert.equal(qr.modules.length, sz);
    assert.equal(qr.modules[0].length, sz);
  }
});

test('draws exact finder patterns, separators, timing patterns and dark module', () => {
  const qr = QR.encode('hello');
  const s = qr.size;
  const checkFinder = (tr, lc) => {
    for (let r = 0; r < 7; r += 1) {
      for (let c = 0; c < 7; c += 1) {
        const expected = r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
        assert.equal(qr.modules[tr + r][lc + c], expected, `finder(${tr},${lc}) at ${r},${c}`);
      }
    }
  };
  checkFinder(0, 0);
  checkFinder(0, s - 7);
  checkFinder(s - 7, 0);
  for (let i = 0; i < 8; i += 1) {
    assert.equal(qr.modules[7][i], false);
    assert.equal(qr.modules[i][7], false);
  }
  for (let i = 8; i < s - 8; i += 1) {
    assert.equal(qr.modules[6][i], i % 2 === 0);
    assert.equal(qr.modules[i][6], i % 2 === 0);
  }
  assert.equal(qr.modules[s - 8][8], true);
});

test('format info constant matches ISO/IEC 18004 Level M mask 0', () => {
  assert.equal(computeFormatBits(0, 0), 0x5412);
});

test('round-trips and satisfies RS + BCH checks for single-block and multi-block QR codes', () => {
  const samples = [
    'Hi',
    '01234567',
    'https://crunchyroll.com/ok',
    'https://www.crunchyroll.com/activate?code=77zm6u',
    'https://www.crunchyroll.com/activate?code=' + 'X'.repeat(40),
    'https://www.crunchyroll.com/activate?code=' + 'Z'.repeat(60),
  ];
  for (const s of samples) {
    const qr = QR.encode(s);
    assertValidRsAndDecode(qr, s);
  }
});

test('rejects empty and oversized payloads', () => {
  assert.throws(() => QR.encode(''), /empty/i);
  assert.throws(() => QR.encode('x'.repeat(107)), /too long/i);
});
