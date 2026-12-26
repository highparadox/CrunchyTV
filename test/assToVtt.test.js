'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { convertAssToVtt } = require('../service/assToVtt');

const HEADER = [
  '[Script Info]',
  'Title: t',
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
].join('\n');

test('converts a basic dialogue line', () => {
  const ass = HEADER + '\nDialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,Hello world';
  const out = convertAssToVtt(ass);
  assert.equal(out.cueCount, 1);
  assert.equal(out.vtt, 'WEBVTT\n\n00:00:01.500 --> 00:00:03.000\nHello world\n');
});

test('keeps commas inside the text column', () => {
  const ass = HEADER + '\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Well, yes, indeed';
  assert.match(convertAssToVtt(ass).vtt, /Well, yes, indeed/);
});

test('maps italic/bold toggles and escapes HTML', () => {
  const ass = HEADER + '\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\i1}a < b{\\i0} & {\\b1}c{\\b0}';
  const vtt = convertAssToVtt(ass).vtt;
  assert.match(vtt, /<i>a &lt; b<\/i> &amp; <b>c<\/b>/);
});

test('never emits raw injected markup', () => {
  const ass = HEADER + '\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,<script>alert(1)</script><img src=x>';
  const vtt = convertAssToVtt(ass).vtt;
  assert.equal(vtt.includes('<script>'), false);
  assert.equal(vtt.includes('<img'), false);
});

test('closes unbalanced italic tags', () => {
  const ass = HEADER + '\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\i1}never closed';
  assert.match(convertAssToVtt(ass).vtt, /<i>never closed<\/i>/);
});

test('top alignment adds line setting; line breaks become newlines', () => {
  const ass = HEADER + '\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an8}top\\Nline2';
  const vtt = convertAssToVtt(ass).vtt;
  assert.match(vtt, /00:00:01\.000 --> 00:00:02\.000 line:10%\ntop\nline2/);
});

test('skips drawing commands and counts them', () => {
  const ass = HEADER + '\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\p1}m 0 0 l 10 10{\\p0}';
  const out = convertAssToVtt(ass);
  assert.equal(out.cueCount, 0);
  assert.equal(out.skippedDrawings, 1);
});

test('drops invalid timings and sorts + dedupes cues', () => {
  const ass = HEADER + [
    '',
    'Dialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,second',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,first',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,first',
    'Dialogue: 0,0:00:09.00,0:00:08.00,Default,,0,0,0,,backwards',
    'Dialogue: 0,garbage,0:00:08.00,Default,,0,0,0,,badtime',
  ].join('\n');
  const out = convertAssToVtt(ass);
  assert.equal(out.cueCount, 2);
  assert.ok(out.vtt.indexOf('first') < out.vtt.indexOf('second'));
  assert.equal(out.vtt.includes('backwards'), false);
});

test('handles BOM, CRLF, empty and non-string input', () => {
  const ass = '\uFEFF' + HEADER.replace(/\n/g, '\r\n') + '\r\nDialogue: 0,1:02:03.4,1:02:04.5,Default,,0,0,0,,hi';
  assert.match(convertAssToVtt(ass).vtt, /01:02:03\.400 --> 01:02:04\.500/);
  assert.equal(convertAssToVtt('').vtt, 'WEBVTT\n\n');
  assert.equal(convertAssToVtt(null).cueCount, 0);
});
