'use strict';

function parseAssTimeToMs(str) {
  const m = /^(\d+):(\d{1,2}):(\d{1,2})\.(\d{1,3})$/.exec(String(str || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3]);
  const fracRaw = m[4];
  let ms = 0;
  if (fracRaw.length === 1) ms = Number(fracRaw) * 100;
  else if (fracRaw.length === 2) ms = Number(fracRaw) * 10;
  else ms = Number(fracRaw.slice(0, 3));
  return (((h * 60 + min) * 60) + sec) * 1000 + ms;
}

function formatVttTime(totalMs) {
  const clamped = Math.max(0, Math.round(totalMs));
  const h = Math.floor(clamped / 3600000);
  const m = Math.floor((clamped % 3600000) / 60000);
  const s = Math.floor((clamped % 60000) / 1000);
  const ms = clamped % 1000;
  return (
    String(h).padStart(2, '0') + ':' +
    String(m).padStart(2, '0') + ':' +
    String(s).padStart(2, '0') + '.' +
    String(ms).padStart(3, '0')
  );
}

function escapeVttText(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function convertDialogueText(rawText) {
  let text = String(rawText || '');

  // Skip ASS vector/drawing commands (e.g. {\p1}m 0 0 l 10 10{\p0})
  if (/\{\\[^}]*\\?p[1-9]\b[^}]*\}/.test(text)) {
    return { skippedDrawing: true, isTop: false, text: '' };
  }

  // Detect top alignment (\an7, \an8, \an9 or legacy SSA \a6, \a7, \a8)
  const isTop = /\\an[789]\b|\\a[678]\b/.test(text);

  // Preserve italic/bold toggles using private-use placeholders
  const I_OPEN = '\uE000';
  const I_CLOSE = '\uE001';
  const B_OPEN = '\uE002';
  const B_CLOSE = '\uE003';

  text = text.replace(/\{([^}]*)\}/g, function (_, tags) {
    let replacement = '';
    const tokenRegex = /\\(i|b)([01])/g;
    let match;
    while ((match = tokenRegex.exec(tags)) !== null) {
      if (match[1] === 'i') {
        replacement += match[2] === '1' ? I_OPEN : I_CLOSE;
      } else if (match[1] === 'b') {
        replacement += match[2] === '1' ? B_OPEN : B_CLOSE;
      }
    }
    return replacement;
  });

  // Line breaks and non-breaking spaces
  text = text.replace(/\\N/g, '\n').replace(/\\n/g, '\n').replace(/\\h/g, '\u00a0');

  // Escape HTML/VTT special chars before restoring balanced formatting tags
  text = escapeVttText(text);

  let out = '';
  let italicOpen = false;
  let boldOpen = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === I_OPEN) {
      if (!italicOpen) {
        out += '<i>';
        italicOpen = true;
      }
    } else if (ch === I_CLOSE) {
      if (italicOpen) {
        out += '</i>';
        italicOpen = false;
      }
    } else if (ch === B_OPEN) {
      if (!boldOpen) {
        out += '<b>';
        boldOpen = true;
      }
    } else if (ch === B_CLOSE) {
      if (boldOpen) {
        out += '</b>';
        boldOpen = false;
      }
    } else {
      out += ch;
    }
  }
  if (italicOpen) out += '</i>';
  if (boldOpen) out += '</b>';

  // Clean empty formatting tags and whitespace per line
  out = out
    .replace(/<i><\/i>/g, '')
    .replace(/<b><\/b>/g, '')
    .split('\n')
    .map(function (line) {
      return line.trim();
    })
    .filter(function (line, idx, arr) {
      return line.length > 0 || (idx > 0 && idx < arr.length - 1);
    })
    .join('\n')
    .trim();

  // Strip tags just to verify there is visible text left
  const plain = out.replace(/<\/?[ib]>/g, '').trim();
  if (!plain) {
    return { skippedDrawing: false, isTop: isTop, text: '' };
  }

  return { skippedDrawing: false, isTop: isTop, text: out };
}

function convertAssToVtt(assText) {
  const lines = String(assText || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  let inEvents = false;
  let formatCols = null;
  let startIdx = 1;
  let endIdx = 2;
  let textIdx = 9;
  let skippedDrawings = 0;
  const cues = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(';')) continue;

    if (/^\[.*\]$/.test(trimmed)) {
      inEvents = trimmed.toLowerCase() === '[events]';
      continue;
    }
    if (!inEvents) continue;

    if (trimmed.toLowerCase().startsWith('format:')) {
      formatCols = trimmed
        .slice(7)
        .split(',')
        .map(function (c) {
          return c.trim().toLowerCase();
        });
      const sIdx = formatCols.indexOf('start');
      const eIdx = formatCols.indexOf('end');
      const tIdx = formatCols.indexOf('text');
      if (sIdx >= 0) startIdx = sIdx;
      if (eIdx >= 0) endIdx = eIdx;
      if (tIdx >= 0) textIdx = tIdx;
      continue;
    }

    if (!trimmed.toLowerCase().startsWith('dialogue:')) continue;

    const payload = line.slice(line.indexOf(':') + 1).replace(/^\s*/, '');
    const parts = payload.split(',');
    const needed = Math.max(startIdx, endIdx, textIdx);
    if (parts.length <= needed) continue;

    const startMs = parseAssTimeToMs(parts[startIdx]);
    const endMs = parseAssTimeToMs(parts[endIdx]);
    if (startMs === null || endMs === null || endMs <= startMs) continue;

    const rawText = parts.slice(textIdx).join(',');
    const converted = convertDialogueText(rawText);
    if (converted.skippedDrawing) {
      skippedDrawings += 1;
      continue;
    }
    if (!converted.text) continue;

    cues.push({
      startMs: startMs,
      endMs: endMs,
      isTop: converted.isTop,
      text: converted.text,
    });
  }

  cues.sort(function (a, b) {
    if (a.startMs !== b.startMs) return a.startMs - b.startMs;
    return a.endMs - b.endMs;
  });

  const seen = new Set();
  const outputCues = [];
  for (let i = 0; i < cues.length; i += 1) {
    const c = cues[i];
    const key = c.startMs + '|' + c.endMs + '|' + (c.isTop ? 'T' : 'B') + '|' + c.text;
    if (seen.has(key)) continue;
    seen.add(key);
    const settings = c.isTop ? ' line:10%' : '';
    outputCues.push(
      formatVttTime(c.startMs) + ' --> ' + formatVttTime(c.endMs) + settings + '\n' + c.text
    );
  }

  return {
    vtt: 'WEBVTT\n\n' + outputCues.join('\n\n') + (outputCues.length ? '\n' : ''),
    cueCount: outputCues.length,
    skippedDrawings: skippedDrawings,
  };
}

module.exports = {
  convertAssToVtt: convertAssToVtt,
};
