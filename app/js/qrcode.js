/* CrunchyTV — Zero-dependency ISO/IEC 18004 QR Code encoder
 * Supports Byte mode, Error Correction Level M, Versions 1–6 (up to 106 UTF-8 bytes).
 * Renders crisp inline SVG purely via createElementNS (never innerHTML).
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CrunchyQR = api;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  // ISO/IEC 18004 Table 9 — Error Correction Level M, Versions 1–6
  var VERSION_SPECS = [
    null,
    { version: 1, size: 21, dataCap: 14, blocks: 1, dataPerBlock: 16, ecPerBlock: 10, remBits: 0, align: [] },
    { version: 2, size: 25, dataCap: 26, blocks: 1, dataPerBlock: 28, ecPerBlock: 16, remBits: 7, align: [6, 18] },
    { version: 3, size: 29, dataCap: 42, blocks: 1, dataPerBlock: 44, ecPerBlock: 26, remBits: 7, align: [6, 22] },
    { version: 4, size: 33, dataCap: 62, blocks: 2, dataPerBlock: 32, ecPerBlock: 18, remBits: 7, align: [6, 26] },
    { version: 5, size: 37, dataCap: 84, blocks: 2, dataPerBlock: 43, ecPerBlock: 24, remBits: 7, align: [6, 30] },
    { version: 6, size: 41, dataCap: 106, blocks: 4, dataPerBlock: 27, ecPerBlock: 16, remBits: 7, align: [6, 34] },
  ];

  // GF(256) with primitive polynomial 0x11d (x^8 + x^4 + x^3 + x^2 + 1)
  var GF_EXP = new Array(512);
  var GF_LOG = new Array(256);
  (function initGf() {
    var x = 1;
    for (var i = 0; i < 255; i += 1) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j += 1) {
      GF_EXP[j] = GF_EXP[j - 255];
    }
    GF_LOG[0] = -1;
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    var poly = [1];
    for (var i = 0; i < degree; i += 1) {
      var next = new Array(poly.length + 1).fill(0);
      var root = GF_EXP[i];
      for (var j = 0; j < poly.length; j += 1) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], root);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeRemainder(data, ecCount) {
    var gen = rsGeneratorPoly(ecCount);
    var rem = new Array(ecCount).fill(0);
    for (var i = 0; i < data.length; i += 1) {
      var factor = data[i] ^ rem.shift();
      rem.push(0);
      if (factor !== 0) {
        for (var j = 0; j < ecCount; j += 1) {
          rem[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return rem;
  }

  function utf8Bytes(str) {
    if (typeof TextEncoder === 'function') {
      return Array.from(new TextEncoder().encode(str));
    }
    var out = [];
    for (var i = 0; i < str.length; i += 1) {
      var c = str.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        var c2 = str.charCodeAt(i + 1);
        if (c2 >= 0xdc00 && c2 <= 0xdfff) {
          var cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
          out.push(
            0xf0 | (cp >> 18),
            0x80 | ((cp >> 12) & 0x3f),
            0x80 | ((cp >> 6) & 0x3f),
            0x80 | (cp & 0x3f)
          );
          i += 1;
        }
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return out;
  }

  function selectVersion(byteLen) {
    for (var v = 1; v < VERSION_SPECS.length; v += 1) {
      if (byteLen <= VERSION_SPECS[v].dataCap) return VERSION_SPECS[v];
    }
    throw new Error('QR payload too long: ' + byteLen + ' bytes (max 106)');
  }

  function pushBits(buf, value, len) {
    for (var i = len - 1; i >= 0; i -= 1) {
      buf.push((value >>> i) & 1);
    }
  }

  function buildDataCodewords(bytes, spec) {
    var totalDataBytes = spec.blocks * spec.dataPerBlock;
    var totalDataBits = totalDataBytes * 8;
    var bits = [];
    // Mode indicator: Byte (0100) + 8-bit character count (Versions 1–9)
    pushBits(bits, 0x4, 4);
    pushBits(bits, bytes.length, 8);
    for (var i = 0; i < bytes.length; i += 1) {
      pushBits(bits, bytes[i], 8);
    }
    // Terminator (up to 4 zero bits)
    var termLen = Math.min(4, totalDataBits - bits.length);
    for (var t = 0; t < termLen; t += 1) bits.push(0);
    // Align to byte boundary
    while (bits.length % 8 !== 0) bits.push(0);

    var codewords = [];
    for (var b = 0; b < bits.length; b += 8) {
      var val = 0;
      for (var k = 0; k < 8; k += 1) val = (val << 1) | bits[b + k];
      codewords.push(val);
    }
    // Pad bytes 0xEC, 0x11 alternating
    var padIdx = 0;
    while (codewords.length < totalDataBytes) {
      codewords.push(padIdx % 2 === 0 ? 0xec : 0x11);
      padIdx += 1;
    }
    return codewords;
  }

  function interleaveWithEcc(dataCodewords, spec) {
    var dataBlocks = [];
    var eccBlocks = [];
    var offset = 0;
    for (var b = 0; b < spec.blocks; b += 1) {
      var slice = dataCodewords.slice(offset, offset + spec.dataPerBlock);
      offset += spec.dataPerBlock;
      dataBlocks.push(slice);
      eccBlocks.push(rsComputeRemainder(slice, spec.ecPerBlock));
    }

    var interleaved = [];
    for (var d = 0; d < spec.dataPerBlock; d += 1) {
      for (var db = 0; db < dataBlocks.length; db += 1) {
        interleaved.push(dataBlocks[db][d]);
      }
    }
    for (var e = 0; e < spec.ecPerBlock; e += 1) {
      for (var eb = 0; eb < eccBlocks.length; eb += 1) {
        interleaved.push(eccBlocks[eb][e]);
      }
    }

    var outBits = [];
    for (var i = 0; i < interleaved.length; i += 1) {
      pushBits(outBits, interleaved[i], 8);
    }
    for (var r = 0; r < spec.remBits; r += 1) outBits.push(0);
    return outBits;
  }

  function computeFormatBits(ecLevelBits, maskId) {
    var data = ((ecLevelBits & 0x3) << 3) | (maskId & 0x7);
    var rem = data;
    for (var i = 0; i < 10; i += 1) {
      rem = (rem << 1) ^ (((rem >>> 9) & 1) * 0x537);
    }
    var bits = ((data << 10) | (rem & 0x3ff)) ^ 0x5412;
    return bits & 0x7fff;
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
      default: return false;
    }
  }

  function makeGrid(size, fill) {
    var grid = new Array(size);
    for (var r = 0; r < size; r += 1) {
      grid[r] = new Array(size).fill(fill);
    }
    return grid;
  }

  function drawFunctionPatterns(spec) {
    var size = spec.size;
    var modules = makeGrid(size, false);
    var isFunc = makeGrid(size, false);

    function setFunc(r, c, dark) {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      modules[r][c] = Boolean(dark);
      isFunc[r][c] = true;
    }

    function drawFinder(top, left) {
      for (var dr = -1; dr <= 7; dr += 1) {
        for (var dc = -1; dc <= 7; dc += 1) {
          var r = top + dr;
          var c = left + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          var inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          var border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          var core = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFunc(r, c, inside && (border || core));
        }
      }
    }

    function drawAlignment(cr, cc) {
      for (var dr = -2; dr <= 2; dr += 1) {
        for (var dc = -2; dc <= 2; dc += 1) {
          var dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(cr + dr, cc + dc, dist !== 1);
        }
      }
    }

    // Finder patterns + separators
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment patterns (skipping overlaps with finder corners)
    var pos = spec.align;
    for (var i = 0; i < pos.length; i += 1) {
      for (var j = 0; j < pos.length; j += 1) {
        if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) {
          continue;
        }
        drawAlignment(pos[i], pos[j]);
      }
    }

    // Timing patterns
    for (var t = 8; t < size - 8; t += 1) {
      setFunc(6, t, t % 2 === 0);
      setFunc(t, 6, t % 2 === 0);
    }

    // Reserve format information strips + dark module
    for (var f = 0; f <= 8; f += 1) {
      if (!isFunc[8][f]) setFunc(8, f, false);
      if (!isFunc[f][8]) setFunc(f, 8, false);
    }
    for (var g = 0; g < 8; g += 1) {
      setFunc(8, size - 1 - g, false);
      if (g < 7) setFunc(size - 1 - g, 8, false);
    }
    setFunc(size - 8, 8, true);

    return { modules: modules, isFunc: isFunc };
  }

  function applyFormatBits(modules, size, maskId) {
    // Error Correction Level M indicator = 0b00
    var bits = computeFormatBits(0, maskId);
    for (var i = 0; i <= 5; i += 1) modules[i][8] = Boolean((bits >>> i) & 1);
    modules[7][8] = Boolean((bits >>> 6) & 1);
    modules[8][8] = Boolean((bits >>> 7) & 1);
    modules[8][7] = Boolean((bits >>> 8) & 1);
    for (var j = 9; j < 15; j += 1) modules[8][14 - j] = Boolean((bits >>> j) & 1);

    for (var k = 0; k < 8; k += 1) modules[8][size - 1 - k] = Boolean((bits >>> k) & 1);
    for (var m = 8; m < 15; m += 1) modules[size - 15 + m][8] = Boolean((bits >>> m) & 1);
    modules[size - 8][8] = true;
  }

  function placeDataBits(modules, isFunc, size, allBits) {
    var bitIdx = 0;
    var upward = true;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var step = 0; step < size; step += 1) {
        var r = upward ? (size - 1 - step) : step;
        for (var dx = 0; dx < 2; dx += 1) {
          var c = right - dx;
          if (!isFunc[r][c]) {
            modules[r][c] = bitIdx < allBits.length ? Boolean(allBits[bitIdx]) : false;
            bitIdx += 1;
          }
        }
      }
      upward = !upward;
    }
  }

  function applyMask(modules, isFunc, size, maskId) {
    for (var r = 0; r < size; r += 1) {
      for (var c = 0; c < size; c += 1) {
        if (!isFunc[r][c] && maskBit(maskId, r, c)) {
          modules[r][c] = !modules[r][c];
        }
      }
    }
  }

  function computePenalty(modules, size) {
    var penalty = 0;
    // Rule 1: runs of 5+ same color in rows and columns
    function scoreLine(getCell) {
      var runColor = getCell(0);
      var runLen = 1;
      for (var i = 1; i < size; i += 1) {
        var cur = getCell(i);
        if (cur === runColor) {
          runLen += 1;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runColor = cur;
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }

    for (var r = 0; r < size; r += 1) {
      scoreLine(function (c) { return modules[r][c]; });
    }
    for (var c = 0; c < size; c += 1) {
      scoreLine(function (r2) { return modules[r2][c]; });
    }

    // Rule 2: 2x2 solid blocks
    for (var br = 0; br < size - 1; br += 1) {
      for (var bc = 0; bc < size - 1; bc += 1) {
        var v = modules[br][bc];
        if (modules[br][bc + 1] === v && modules[br + 1][bc] === v && modules[br + 1][bc + 1] === v) {
          penalty += 3;
        }
      }
    }

    // Rule 3: finder-like 1:1:3:1:1 pattern with 4 light modules on either side
    function matchFinderRatio(getCell) {
      for (var i = 0; i <= size - 11; i += 1) {
        var p1 = getCell(i) && !getCell(i + 1) && getCell(i + 2) && getCell(i + 3) && getCell(i + 4) &&
          !getCell(i + 5) && getCell(i + 6) && !getCell(i + 7) && !getCell(i + 8) && !getCell(i + 9) && !getCell(i + 10);
        var p2 = !getCell(i) && !getCell(i + 1) && !getCell(i + 2) && !getCell(i + 3) && getCell(i + 4) &&
          !getCell(i + 5) && getCell(i + 6) && getCell(i + 7) && getCell(i + 8) && !getCell(i + 9) && getCell(i + 10);
        if (p1 || p2) penalty += 40;
      }
    }
    for (var fr = 0; fr < size; fr += 1) {
      matchFinderRatio(function (fc) { return modules[fr][fc]; });
    }
    for (var fc = 0; fc < size; fc += 1) {
      matchFinderRatio(function (fr2) { return modules[fr2][fc]; });
    }

    // Rule 4: dark module balance
    var dark = 0;
    for (var dr = 0; dr < size; dr += 1) {
      for (var dc = 0; dc < size; dc += 1) {
        if (modules[dr][dc]) dark += 1;
      }
    }
    var pct = (dark * 100) / (size * size);
    var deviation = Math.floor(Math.abs(pct - 50) / 5);
    penalty += deviation * 10;
    return penalty;
  }

  function cloneGrid(grid) {
    return grid.map(function (row) { return row.slice(); });
  }

  function encode(text) {
    var input = String(text === undefined || text === null ? '' : text);
    if (!input) {
      throw new Error('QR payload must not be empty');
    }
    var bytes = utf8Bytes(input);
    var spec = selectVersion(bytes.length);
    var dataCodewords = buildDataCodewords(bytes, spec);
    var allBits = interleaveWithEcc(dataCodewords, spec);
    var base = drawFunctionPatterns(spec);
    placeDataBits(base.modules, base.isFunc, spec.size, allBits);

    var bestMask = 0;
    var bestPenalty = Infinity;
    var bestModules = null;
    for (var m = 0; m < 8; m += 1) {
      var candidate = cloneGrid(base.modules);
      applyMask(candidate, base.isFunc, spec.size, m);
      applyFormatBits(candidate, spec.size, m);
      var p = computePenalty(candidate, spec.size);
      if (p < bestPenalty) {
        bestPenalty = p;
        bestMask = m;
        bestModules = candidate;
      }
    }

    return {
      version: spec.version,
      size: spec.size,
      mask: bestMask,
      modules: bestModules,
    };
  }

  function renderSvg(text, opts) {
    if (typeof document === 'undefined' || !document.createElementNS) {
      throw new Error('renderSvg requires a DOM environment');
    }
    var options = opts || {};
    var margin = typeof options.margin === 'number' ? Math.max(0, Math.floor(options.margin)) : 4;
    var darkColor = options.darkColor || '#000000';
    var lightColor = options.lightColor || '#FFFFFF';
    var qr = encode(text);
    var total = qr.size + margin * 2;
    var NS = 'http://www.w3.org/2000/svg';

    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('xmlns', NS);
    svg.setAttribute('viewBox', '0 0 ' + total + ' ' + total);
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', options.label || 'QR Code');

    var bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('x', '0');
    bg.setAttribute('y', '0');
    bg.setAttribute('width', String(total));
    bg.setAttribute('height', String(total));
    bg.setAttribute('fill', lightColor);
    svg.appendChild(bg);

    var cmds = [];
    for (var r = 0; r < qr.size; r += 1) {
      for (var c = 0; c < qr.size; c += 1) {
        if (qr.modules[r][c]) {
          cmds.push('M' + (c + margin) + ' ' + (r + margin) + 'h1v1h-1z');
        }
      }
    }
    var path = document.createElementNS(NS, 'path');
    path.setAttribute('d', cmds.join(''));
    path.setAttribute('fill', darkColor);
    svg.appendChild(path);

    return svg;
  }

  return {
    VERSION_SPECS: VERSION_SPECS,
    encode: encode,
    renderSvg: renderSvg,
    _internals: {
      GF_EXP: GF_EXP,
      GF_LOG: GF_LOG,
      gfMul: gfMul,
      computeFormatBits: computeFormatBits,
      drawFunctionPatterns: drawFunctionPatterns,
    },
  };
});
