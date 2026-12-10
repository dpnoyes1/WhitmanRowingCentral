// Tests for the erg screen reader and checks (lib/ergscreen.mjs, lib/ergchecks.mjs).
// All data here is made up. No photos, no network: the model is a fake client.
import assert from 'node:assert';
import * as R from '../lib/ergscreen.mjs';
import * as C from '../lib/ergchecks.mjs';
import { makeKeepCopy, shrinkForReading, READ_TARGET_BYTES, TARGET_BYTES } from '../lib/photocopy.mjs';
import sharp from 'sharp';
import { entryPieces, titleNote } from '../lib/slackphoto.mjs';

const TODAY = '2026-10-28';

// A model answer in the shape SCHEMA asks for. Override any part.
const piece = (time, meters, split, rate = 24) => ({ time, meters, split, rate });
const answer = (over = {}) => ({
  title: '2000m',
  date: '',
  split_label: '/500m',
  total: { time: '8:00.0', meters: 2000, avg_split: '2:00.0', avg_rate: 24 },
  total_time_incl_rest: '',
  rest_meters: null,
  meters_column: 'cumulative',
  pieces: [piece('2:00.0', 500, '2:00.0'), piece('2:00.0', 1000, '2:00.0'), piece('2:00.0', 1500, '2:00.0'), piece('2:00.0', 2000, '2:00.0')],
  flags: [],
  ...over,
});
const read = (over) => R.normalizeRead(answer(over));
const codes = (res) => res.issues.map((i) => i.code);

// A tiny JPEG: SOI, EXIF (APP1) with a GPS marker, APP0, a comment, a fake frame, scan data, EOI.
const seg = (marker, body) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff]), Buffer.from(body)]);
const fakeJpeg = () => Buffer.concat([
  Buffer.from([0xff, 0xd8]),
  seg(0xe0, 'JFIF\0abc'),
  seg(0xe1, 'Exif\0\0GPSLatitude=44.0'),
  seg(0xfe, 'taken by a phone'),
  seg(0xc0, 'frame-data'),
  Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0x11, 0x22, 0xff, 0xd9]),
]);

const fakeClient = (reply) => {
  const calls = [];
  return { calls, messages: { create: async (req) => { calls.push(req); if (reply instanceof Error) throw reply; return reply; } } };
};
const okReply = (obj, extra = {}) => ({
  stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(obj) }], usage: { input_tokens: 2668, output_tokens: 900 }, ...extra,
});

export default function photoTests(test) {
  test('photo: a live-display BikeErg screen is read and saved as the final result (Alexa, 2026-12-07)', () => {
    const live = answer({ live_screen: true, title: '', split_label: '/1000m', rate_label: 'rpm', total: { time: '15:07', meters: 6354, avg_split: '2:22.8', avg_rate: null }, meters_column: 'none', pieces: [] });
    const res = C.runChecks(R.normalizeRead(live), { today: TODAY, priorTotals: [] });
    assert.strictEqual(res.read.machine, 'BikeErg');
    assert.strictEqual(res.status, 'clean');
    assert.deepStrictEqual(codes(res), []);   // David 2026-12-07: a live screen is the final result, no in-progress flag
    // the same numbers on a finished screen are a pace mismatch (0.35 s short); live allows 1.5 s
    const done = C.runChecks(R.normalizeRead({ ...live, live_screen: false }), { today: TODAY, priorTotals: [] });
    assert.strictEqual(done.status, 'hold');
  });

  test('photo: clock parsing', () => {
    assert.strictEqual(R.parseClock('2:19.6'), 139.6);
    assert.strictEqual(R.parseClock('1:02:03.4'), 3723.4);
    assert.strictEqual(R.parseClock(':56.7'), 56.7);
    assert.strictEqual(R.parseClock('56.7'), 56.7);
    assert.strictEqual(R.parseClock('20:00'), 1200);
    assert.strictEqual(R.parseClock(''), null);
    assert.strictEqual(R.parseClock('abc'), null);
    assert.strictEqual(R.parseClock(null), null);
  });

  test('photo: machine comes from the split label', () => {
    assert.strictEqual(R.machineFromSplitLabel('/500m'), 'RowErg');
    assert.strictEqual(R.machineFromSplitLabel(' /1000m '), 'BikeErg');
    assert.strictEqual(R.machineFromSplitLabel(''), null);
    assert.strictEqual(R.machineFromSplitLabel('/250m'), null);
  });

  test('photo: running meters become per-piece meters', () => {
    assert.deepStrictEqual(R.decumulate([500, 1000, 1500, 2000], 2000), [500, 500, 500, 500]);
    assert.deepStrictEqual(R.decumulate([250, 500, 750, 1000, 1250, 1500], 1500), [250, 250, 250, 250, 250, 250]);
    assert.strictEqual(R.decumulate([500, 400, 1500], 1500), null, 'not rising');
    assert.strictEqual(R.decumulate([500, 1000], 2000), null, 'does not end at the total');
    const r = read();
    assert.deepStrictEqual(r.pieces.map((p) => p.meters), [500, 500, 500, 500]);
    assert.strictEqual(r.machine, 'RowErg');
    assert.strictEqual(r.totalTimeS, 480);
    // per_piece columns are left alone
    const per = read({ meters_column: 'per_piece', pieces: [piece('2:00.0', 500, '2:00.0'), piece('2:00.0', 500, '2:00.0')] });
    assert.deepStrictEqual(per.pieces.map((p) => p.meters), [500, 500]);
    // a running total that does not add up is flagged, not guessed
    const bad = read({ pieces: [piece('2:00.0', 500, '2:00.0'), piece('2:00.0', 900, '2:00.0')] });
    assert.strictEqual(bad.metersColumn, 'unclear');
    assert.ok(bad.flags.some((f) => /running total/.test(f)));
  });

  test('photo: normalizing tolerates missing and odd fields', () => {
    const r = R.normalizeRead({ title: ' 2000m ', total: { time: '', meters: null, avg_split: 'x', avg_rate: null }, pieces: [{ time: '??', meters: 'a', split: '', rate: null }], flags: ['a', '', 7, 'b'] });
    assert.strictEqual(r.totalTimeS, null);
    assert.strictEqual(r.totalMeters, null);
    assert.strictEqual(r.avgSplitS, null);
    assert.strictEqual(r.pieces[0].timeS, null);
    assert.strictEqual(r.pieces[0].meters, null);
    assert.deepStrictEqual(r.flags, ['a', 'b']);
    assert.strictEqual(r.machine, null);
    assert.strictEqual(r.title, '2000m');
  });

  test('photo: metadata is stripped from JPEG and PNG', () => {
    const out = R.stripImageMetadata(fakeJpeg());
    const text = out.toString('latin1');
    assert.ok(!/GPSLatitude|Exif|taken by a phone/.test(text), 'EXIF and comment gone');
    assert.ok(/JFIF/.test(text) && /frame-data/.test(text), 'image segments kept');
    assert.deepStrictEqual([...out.subarray(0, 2)], [0xff, 0xd8]);
    assert.ok(out.includes(Buffer.from([0x11, 0x22, 0xff, 0xd9])), 'scan data kept');
    const chunk = (type, body) => { const b = Buffer.alloc(12 + body.length); b.writeUInt32BE(body.length, 0); b.write(type, 4, 'latin1'); Buffer.from(body).copy(b, 8); return b; };
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', '0123456789abc'), chunk('eXIf', 'GPS'), chunk('tEXt', 'Comment\0hi'), chunk('IDAT', 'pixels'), chunk('IEND', '')]);
    const p = R.stripImageMetadata(png).toString('latin1');
    assert.ok(!/GPS|Comment/.test(p) && /IHDR/.test(p) && /pixels/.test(p) && /IEND/.test(p));
    assert.throws(() => R.stripImageMetadata(Buffer.from('GIF89a....')), /JPEG or PNG/);
    assert.throws(() => R.stripImageMetadata(Buffer.from([0xff, 0xd8, 0x12, 0x34])), /Damaged/);
  });

  test('photo: readErgScreen sends a stripped image and returns a normalized read', async () => {
    const client = fakeClient(okReply(answer()));
    const res = await R.readErgScreen({ client, bytes: fakeJpeg() });
    assert.ok(res.ok);
    assert.strictEqual(res.model, 'claude-haiku-5-5');
    assert.strictEqual(res.read.totalMeters, 2000);
    assert.deepStrictEqual(res.usage, { input: 2668, output: 900 });
    const req = client.calls[0];
    assert.strictEqual(req.max_tokens, 4000);
    assert.deepStrictEqual(req.output_config.format.schema, R.SCHEMA);
    assert.ok(!('temperature' in req) && !('thinking' in req), 'no sampling or thinking settings');
    const img = req.messages[0].content[0];
    assert.strictEqual(img.source.media_type, 'image/jpeg');
    const sent = Buffer.from(img.source.data, 'base64').toString('latin1');
    assert.ok(!/GPSLatitude|Exif/.test(sent), 'no EXIF reaches the model');
    assert.ok(/Concept2/.test(req.messages[0].content[1].text), 'prompt included');
    const retry = await R.readErgScreen({ client, bytes: fakeJpeg(), model: R.MODELS.retry });
    assert.strictEqual(client.calls[1].model, 'claude-sonnet-5-5');
    assert.strictEqual(retry.model, 'claude-sonnet-5-5');
  });

  test('photo: readErgScreen reports failures instead of throwing', async () => {
    const bytes = fakeJpeg();
    const fail = async (reply, b = bytes) => R.readErgScreen({ client: fakeClient(reply), bytes: b });
    assert.strictEqual((await fail(okReply(answer(), { stop_reason: 'refusal' }))).reason, 'refused');
    assert.strictEqual((await fail(okReply(answer(), { stop_reason: 'max_tokens' }))).reason, 'truncated');
    assert.strictEqual((await fail({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'not json' }] })).reason, 'bad_reply');
    assert.strictEqual((await fail({ stop_reason: 'end_turn', content: [] })).reason, 'bad_reply');
    assert.strictEqual((await fail(okReply({ title: 'x' }))).reason, 'bad_reply');
    assert.strictEqual((await fail(new Error('boom'))).reason, 'api_error');
    assert.strictEqual((await fail(okReply(answer()), Buffer.from('GIF89a'))).reason, 'bad_image');
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02]), Buffer.alloc(R.MAX_IMAGE_BYTES + 1)]);
    assert.strictEqual((await fail(okReply(answer()), big)).reason, 'too_large');
  });

  test('photo: clock formatting for messages', () => {
    assert.strictEqual(C.formatClock(360.8), '6:00.8');
    assert.strictEqual(C.formatClock(366.5), '6:06.5');
    assert.strictEqual(C.formatClock(59.95), '1:00.0');
    assert.strictEqual(C.formatClock(3723.4), '62:03.4');
  });

  test('photo: 6x:30/3:30r saves six pieces, not one 3:00 piece', () => {
    const rd = read({ title: '6x:30/3:30r', total: { time: '3:00.0', meters: 870, avg_split: '1:43.4', avg_rate: 38 }, total_time_incl_rest: '', rest_meters: null, meters_column: 'per_piece',
      pieces: [145, 145, 145, 145, 145, 145].map((m) => piece(':30.0', m, '1:43.4', 38)), flags: [] });
    const ps = entryPieces(rd);
    assert.strictEqual(ps.length, 6);
    assert.ok(ps.every((x) => x.timeS === 30));
  });

  test('photo: an interval screen whose title cannot be read is saved from its rows (rest shows)', () => {
    const rows = [145, 144, 147, 142, 145, 146].map((m) => piece(':30.0', m, '1:43.4', 38));
    const base = { title: '6x?30/3?30r', total: { time: '3:00.0', meters: 869, avg_split: '1:43.5', avg_rate: 38 }, meters_column: 'per_piece', pieces: rows, flags: [] };
    // rest meters at the bottom and a Total Time of work plus 6 rests
    let ps = entryPieces(read({ ...base, rest_meters: 1957, total_time_incl_rest: '24:00.0' }));
    assert.strictEqual(ps.length, 6);
    assert.deepStrictEqual(ps.map((x) => x.restS), [210, 210, 210, 210, 210, 0]);
    assert.deepStrictEqual(ps.map((x) => x.meters), [145, 144, 147, 142, 145, 146]);
    // rest meters alone: intervals, rest unknown
    ps = entryPieces(read({ ...base, rest_meters: 1957 }));
    assert.strictEqual(ps.length, 6);
    assert.strictEqual(ps[0].restS, 0);
    // no sign of rest: a single piece with split rows stays one piece
    assert.strictEqual(entryPieces(read({ ...base, rest_meters: null, total_time_incl_rest: '' })).length, 1);
    // rows that don't add up to the total are not taken for intervals
    assert.strictEqual(entryPieces(read({ ...base, rest_meters: 1957, pieces: rows.slice(0, 5) })).length, 1);
    // a single 20:00 with equal 4:00 split rows never becomes five intervals
    const twenty = read({ title: '', total: { time: '20:00.0', meters: 5000, avg_split: '2:00.0', avg_rate: 22 }, meters_column: 'cumulative',
      pieces: [1000, 2000, 3000, 4000, 5000].map((m) => piece('4:00.0', m, '2:00.0', 22)) });
    assert.strictEqual(entryPieces(twenty).length, 1);
    // the coach is told about a title that could not be read
    assert.ok(/not understood; saved as 6 intervals from the rows/.test(titleNote(read({ ...base, rest_meters: 1957 }))));
    assert.strictEqual(titleNote(read({ ...base, title: '6x:30/3:30r', rest_meters: 1957 })), '');
    assert.strictEqual(titleNote(read({ ...base, title: 'Just Row' })), '');
    assert.strictEqual(titleNote(read({ ...base, title: '' })), '');
    assert.ok(/^Title "v500m\/1:00r" not understood$/.test(titleNote(read({ title: 'v500m/1:00r' }))));
  });

  test('photo: every PM5 title seen on real screens so far is understood', () => {
    // Titles ErgBot read from team photos through 2026-11-20 (no names or results here). Add new ones as they appear.
    const seen = {
      '2000m': 'single', '5000m': 'single', '20:00': 'single', '20:06': 'single', '12:53': 'single',
      '4x15:00/1:30r': 'intervals', '4x15:00/2:00r': 'intervals', '3x20:00/2:00r': 'intervals', '6x:30/3:30r': 'intervals',
    };
    for (const [t, kind] of Object.entries(seen)) assert.strictEqual((C.parseTitle(t) || {}).kind, kind, t);
  });

  test('photo: a machine word after the title ("6x:30/3:00r Row") is ignored', () => {
    // Dec 9 2026: app screenshots printed "Row" after the title, so the title was "not understood" (made-up numbers here).
    assert.deepStrictEqual(C.parseTitle('6x:30/3:00r Row'), { kind: 'intervals', reps: 6, by: 'time', value: 30, restS: 180 });
    assert.deepStrictEqual(C.parseTitle('20:00 Row'), { kind: 'single', by: 'time', value: 1200 });
    assert.deepStrictEqual(C.parseTitle('2000m BikeErg'), { kind: 'single', by: 'distance', value: 2000 });
    assert.strictEqual(C.titleNotUnderstood('50:00 Row'), false);
    assert.strictEqual(C.parseTitle('Row'), null);
  });

  test('photo: 6x:30 with one row showing is split evenly over six pieces', () => {
    const rd = read({ title: '6x:30/3:00r Row', total: { time: '3:00.0', meters: 707, avg_split: '2:07.2', avg_rate: null }, meters_column: 'none',
      pieces: [piece(':30.0', 110, '2:16.3', null)] });
    const ps = entryPieces(rd);
    assert.strictEqual(ps.length, 6);
    assert.ok(ps.every((x) => x.timeS === 30));
    assert.strictEqual(ps.reduce((a, x) => a + x.meters, 0), 707);
    assert.strictEqual(ps[5].restS, 0);
    assert.strictEqual(ps[0].restS, 180);
    assert.ok(/split evenly over 6/.test(titleNote(rd)));
    // all rows showing: untouched; total not 6 x 0:30: untouched
    assert.strictEqual(entryPieces(read({ title: '6x:30/3:00r', total: { time: '3:00.0', meters: 870, avg_split: '1:43.4', avg_rate: 38 }, meters_column: 'per_piece', pieces: [145, 145, 145, 145, 145, 145].map((m) => piece(':30.0', m, '1:43.4', 38)) })).length, 6);
    assert.strictEqual(entryPieces(read({ title: '6x:30/3:00r', total: { time: '1:00.0', meters: 300, avg_split: '1:40.0', avg_rate: 38 }, meters_column: 'none', pieces: [piece(':30.0', 150, '1:40.0', 38)] })).length, 1);
  });

  test('photo: titles', () => {
    assert.deepStrictEqual(C.parseTitle('2000m'), { kind: 'single', by: 'distance', value: 2000 });
    assert.deepStrictEqual(C.parseTitle('20:00'), { kind: 'single', by: 'time', value: 1200 });
    assert.deepStrictEqual(C.parseTitle('6x500m/2:00r'), { kind: 'intervals', reps: 6, by: 'distance', value: 500, restS: 120 });
    assert.deepStrictEqual(C.parseTitle('10x3:00/1:15r'), { kind: 'intervals', reps: 10, by: 'time', value: 180, restS: 75 });
    assert.deepStrictEqual(C.parseTitle('3x9:00/4:30r'), { kind: 'intervals', reps: 3, by: 'time', value: 540, restS: 270 });
    // Nov 20 2026: the PM5 printed 6x:30/3:30r (no minutes digit) and the whole screen was saved as one 3:00 piece.
    assert.deepStrictEqual(C.parseTitle('6x:30/3:30r'), { kind: 'intervals', reps: 6, by: 'time', value: 30, restS: 210 });
    assert.deepStrictEqual(C.parseTitle('6x:30/:30r'), { kind: 'intervals', reps: 6, by: 'time', value: 30, restS: 30 });
    assert.deepStrictEqual(C.parseTitle('6x0:30/3:30r'), C.parseTitle('6x:30/3:30r'));
    assert.strictEqual(C.parseTitle('Just Row'), null);
    assert.strictEqual(C.parseTitle(''), null);
  });

  test('photo: screen dates', () => {
    assert.strictEqual(C.parseScreenDate('Oct 27 2026', TODAY), '2026-10-27');
    assert.strictEqual(C.parseScreenDate('October 27, 2026', TODAY), '2026-10-27');
    assert.strictEqual(C.parseScreenDate('Oct 27', TODAY), '2026-10-27');
    assert.strictEqual(C.parseScreenDate('10/27/2026', TODAY), '2026-10-27');
    assert.strictEqual(C.parseScreenDate('2026-10-27', TODAY), '2026-10-27');
    assert.strictEqual(C.parseScreenDate('Mar 15 2105', TODAY), null, 'a misread time of day');
    assert.strictEqual(C.parseScreenDate('Feb 30 2026', TODAY), null);
    assert.strictEqual(C.parseScreenDate('', TODAY), null);
    assert.strictEqual(C.parseScreenDate('hello', TODAY), null);
  });

  test('photo: a clean 2000 m screen passes with no issues', () => {
    const res = C.runChecks(read(), { today: TODAY });
    assert.deepStrictEqual(res.issues, []);
    assert.strictEqual(res.status, 'clean');
  });

  test('photo: splits that do not add up are saved and flagged for the coach', () => {
    const doctored = read({
      total: { time: '6:06.5', meters: 1500, avg_split: '2:02.2', avg_rate: 28 },
      title: '1500m',
      pieces: [piece('1:00.1', 250, '2:00.2'), piece('1:00.1', 250, '2:00.2'), piece('1:00.1', 250, '2:00.2'), piece('1:00.1', 250, '2:00.2'), piece('1:00.2', 250, '2:00.4'), piece('1:00.2', 250, '2:00.4')],
      meters_column: 'per_piece',
    });
    const res = C.runChecks(doctored, { today: TODAY });
    assert.strictEqual(res.status, 'clean', 'the total row reads cleanly, so it is not refused');
    const i = res.issues.find((x) => x.code === 'splits_sum');
    assert.ok(i && i.level === 'flag' && i.coaches);
    assert.ok(/split rows total 6:00.8 but the total row says 6:06.5/.test(i.coach), i.coach);
    assert.strictEqual(i.athlete, '');
  });

  test('photo: time must match meters at the average split', () => {
    const res = C.runChecks(read({ total: { time: '7:30.0', meters: 2000, avg_split: '2:00.0', avg_rate: 24 }, pieces: [] }), { today: TODAY });
    assert.strictEqual(res.status, 'hold');
    assert.deepStrictEqual(codes(res), ['pace_mismatch']);
    // rounding in the average split is not a mismatch
    const ok = C.runChecks(read({ total: { time: '7:37.8', meters: 2000, avg_split: '1:54.5', avg_rate: 28 }, pieces: [] }), { today: TODAY });
    assert.strictEqual(ok.status, 'clean', JSON.stringify(ok.issues));
  });

  test('photo: a real 20:00 where the PM5 average split is cut, not rounded, still passes', () => {
    // 2025-10-23 screen: 4471 m at 2:14.1 works out to 19:59.1, the screen says 20:00.0 (0.9 s off)
    const rows = [['4:00.0', 908, '2:12.1', 26], ['8:00.0', 913, '2:11.4', 27], ['12:00.0', 890, '2:14.8', 26], ['16:00.0', 876, '2:16.9', 25], ['20:00.0', 885, '2:15.5', 25]];
    const screen = (over = {}) => read({ title: '20:00', date: 'Oct 23 2025', total: { time: '20:00.0', meters: 4471, avg_split: '2:14.1', avg_rate: 25 },
      meters_column: 'per_piece', pieces: rows.map(([t, m, s, r]) => piece(t, m, s, r)), ...over });
    const res = C.runChecks(screen(), { today: '2025-10-23' });
    assert.strictEqual(res.status, 'clean', JSON.stringify(res.issues));
    // a real misread is still caught: 2 s off on the same screen holds
    const bad = C.runChecks(screen({ total: { time: '20:02.0', meters: 4471, avg_split: '2:14.1', avg_rate: 25 } }), { today: '2025-10-23' });
    assert.ok(codes(bad).includes('pace_mismatch'), JSON.stringify(bad.issues));
    // one-sided: a screen time SHORTER than the split predicts is a misread, longer by the cut-off is normal
    const short = C.runChecks(screen({ total: { time: '19:58.0', meters: 4471, avg_split: '2:14.1', avg_rate: 25 } }), { today: '2025-10-23' });
    assert.ok(codes(short).includes('pace_mismatch'), 'about 1 s shorter than predicted holds');
    const nov = C.runChecks(read({ title: '20:00', total: { time: '20:00.0', meters: 4890, avg_split: '2:02.6', avg_rate: 30 }, pieces: [] }), { today: TODAY });
    assert.ok(!codes(nov).includes('pace_mismatch'), 'Nov 3 screen (cut split, 1.0 s) passes');
    // and a one-digit slip on a 2k is still caught
    assert.deepStrictEqual(codes(C.runChecks(read({ total: { time: '8:06.0', meters: 2000, avg_split: '2:00.0', avg_rate: 24 }, pieces: [] }), { today: TODAY })), ['pace_mismatch']);
  });

  test('photo: BikeErg splits are per 1000 m', () => {
    const bike = read({ split_label: '/1000m', title: '4000m', total: { time: '8:00.0', meters: 4000, avg_split: '2:00.0', avg_rate: 80 }, pieces: [] });
    assert.strictEqual(bike.machine, 'BikeErg');
    assert.strictEqual(C.runChecks(bike, { today: TODAY }).status, 'clean');
    // the same numbers on a screen that prints s/m (a rower) do not add up
    const row = { ...bike, machine: 'RowErg', avgRate: 24, rateUnit: 's/m' };
    assert.strictEqual(C.runChecks(row, { today: TODAY }).status, 'hold');
  });

  test('photo: a BikeErg screen misread as /500m saves as BikeErg when the time is exactly double', () => {
    // made-up numbers: a 15:00 BikeErg piece at 2:13.4/1000m, 68 rpm, label read as /500m
    const misread = read({ split_label: '/500m', title: '15:00', total: { time: '15:00.5', meters: 6750, avg_split: '2:13.4', avg_rate: 68 }, pieces: [] });
    assert.strictEqual(misread.machine, 'RowErg');
    const res = C.runChecks(misread, { today: TODAY });
    assert.strictEqual(res.read.machine, 'BikeErg');
    assert.strictEqual(res.status, 'clean', JSON.stringify(res.issues));
    const n = res.issues.find((i) => i.code === 'machine_by_pace');
    assert.ok(n && n.level === 'note' && n.coaches && n.athlete === '' && /saved as BikeErg/.test(n.coach), n && n.coach);
    // exactly double is the clue on its own (David, 2026-12-03): a low cadence number does not stop it
    const low = C.runChecks({ ...misread, avgRate: 22 }, { today: TODAY });
    assert.strictEqual(low.read.machine, 'BikeErg');
    assert.ok(/exactly twice/.test(low.issues.find((i) => i.code === 'machine_by_pace').coach));
    // a time that fits neither unit keeps the hold
    assert.strictEqual(C.runChecks({ ...misread, totalTimeS: 700 }, { today: TODAY }).status, 'hold');
  });

  test('photo: the rpm cadence label (instead of s/m) marks a BikeErg even when /1000m was read as /500m', () => {
    const base = { split_label: '/500m', title: '15:00', total: { time: '15:00.5', meters: 6750, avg_split: '2:13.4', avg_rate: 68 }, pieces: [] };
    const rpm = read({ ...base, rate_label: 'rpm' });
    assert.strictEqual(rpm.machine, 'RowErg');
    assert.strictEqual(rpm.rateUnit, 'rpm');
    const res = C.runChecks(rpm, { today: TODAY });
    assert.strictEqual(res.read.machine, 'BikeErg');
    assert.strictEqual(res.status, 'clean', JSON.stringify(res.issues));
    assert.ok(/says rpm/.test(res.issues.find((i) => i.code === 'machine_by_pace').coach));
    // the label alone is enough: even a low cadence number does not stop it
    assert.strictEqual(C.runChecks(read({ ...base, rate_label: 'rpm', total: { ...base.total, avg_rate: 40 } }), { today: TODAY }).read.machine, 'BikeErg');
    // s/m means a rower: the number alone no longer switches it, so it stays held
    assert.strictEqual(C.runChecks(read({ ...base, rate_label: 's/m' }), { today: TODAY }).status, 'hold');
    // no split label at all: the cadence label names the machine
    assert.strictEqual(read({ ...base, split_label: '', rate_label: 'rpm' }).machine, 'BikeErg');
    assert.strictEqual(read({ ...base, split_label: '', rate_label: 's/m' }).machine, 'RowErg');
    // rpm label, but the time fits only /500m: the numbers disagree, keep the hold
    const rower = { ...rpm, totalTimeS: 750, avgSplitS: 111.1, totalMeters: 3375 };
    assert.strictEqual(C.runChecks(rower, { today: TODAY }).read.machine, 'RowErg');
  });

  test('photo: missing numbers are calculated and marked', () => {
    const a = C.fillMissing(read({ total: { time: '8:00.0', meters: null, avg_split: '2:00.0', avg_rate: 24 }, pieces: [] }));
    assert.strictEqual(a.totalMeters, 2000);
    assert.deepStrictEqual(a.calculated, ['meters']);
    const b = C.fillMissing(read({ total: { time: '', meters: 2000, avg_split: '2:00.0', avg_rate: 24 }, pieces: [] }));
    assert.strictEqual(b.totalTimeS, 480);
    const c = C.fillMissing(read({ total: { time: '8:00.0', meters: 2000, avg_split: '', avg_rate: 24 }, pieces: [] }));
    assert.strictEqual(c.avgSplitS, 120);
    const res = C.runChecks(read({ total: { time: '8:00.0', meters: null, avg_split: '2:00.0', avg_rate: 24 }, pieces: [] }), { today: TODAY });
    assert.strictEqual(res.status, 'clean');
    assert.deepStrictEqual(res.issues.map((i) => [i.code, i.level]), [['calculated', 'note']]);
    assert.ok(/calculated from the other numbers, please check/.test(res.issues[0].athlete));
    // Bike time from meters uses 1000 m
    const d = C.fillMissing(read({ split_label: '/1000m', total: { time: '', meters: 4000, avg_split: '2:00.0', avg_rate: 80 }, pieces: [] }));
    assert.strictEqual(d.totalTimeS, 480);
  });

  test('photo: unreadable totals and unknown machine ask the athlete', () => {
    const none = C.runChecks(read({ total: { time: '', meters: null, avg_split: '', avg_rate: null }, pieces: [] }), { today: TODAY });
    assert.strictEqual(none.status, 'ask');
    assert.ok(codes(none).includes('totals_missing'));
    const noLabel = C.runChecks(read({ split_label: '' }), { today: TODAY });
    assert.strictEqual(noLabel.status, 'ask');
    assert.ok(codes(noLabel).includes('machine_unknown'));
    assert.ok(/rower or a BikeErg/.test(noLabel.issues[0].athlete));
  });

  const intervals = (n = 6) => read({
    title: '6x500m/2:00r',
    total: { time: '11:14.4', meters: 3000, avg_split: '1:52.4', avg_rate: 28 },
    total_time_incl_rest: '23:14.4',
    meters_column: 'per_piece',
    pieces: Array.from({ length: n }, () => piece('1:52.4', 500, '1:52.4', 28)),
  });

  test('photo: a complete interval screen passes', () => {
    const res = C.runChecks(intervals(), { today: TODAY });
    assert.deepStrictEqual(res.issues, []);
  });

  test('photo: a scrolled interval screen saves from the total row, flagged', () => {
    const tenOfTen = read({
      title: '10x3:00/1:15r',
      total: { time: '30:00.0', meters: 6974, avg_split: '2:09.0', avg_rate: 26 },
      meters_column: 'per_piece',
      pieces: Array.from({ length: 7 }, () => piece('3:00.0', 697, '2:09.0', 26)),
    });
    const res = C.runChecks(tenOfTen, { today: TODAY });
    assert.strictEqual(res.status, 'clean', 'saved, never refused (David, 2026-11-17)');
    assert.deepStrictEqual(codes(res), ['pieces_missing'], 'no false "doesn\'t add up" for a partial list');
    assert.ok(/only 7 of 10 pieces/.test(res.issues[0].coach) && /total row/.test(res.issues[0].coach), res.issues[0].coach);
  });

  test('photo: an interval workout stopped early saves the pieces done, flagged', () => {
    const threeOfFour = read({
      title: '4x15:00/2:00r',
      total: { time: '45:00.0', meters: 10800, avg_split: '2:05.0', avg_rate: 20 },
      meters_column: 'per_piece',
      pieces: Array.from({ length: 3 }, () => piece('15:00.0', 3600, '2:05.0', 20)),
    });
    const res = C.runChecks(threeOfFour, { today: TODAY });
    assert.strictEqual(res.status, 'clean');
    assert.deepStrictEqual(codes(res), ['pieces_short']);
    assert.ok(/3 of 4 pieces; saved as 3/.test(res.issues[0].coach), res.issues[0].coach);
    assert.strictEqual(res.read.pieces.length, 3);
  });

  test('photo: interval pieces must add to the work totals', () => {
    const r = intervals();
    r.pieces[2] = { ...r.pieces[2], meters: 450 };
    const res = C.runChecks(r, { today: TODAY });
    assert.strictEqual(res.status, 'clean', 'flagged for the coach, not refused');
    assert.ok(codes(res).includes('meters_sum'));
    assert.ok(codes(res).includes('pieces_vs_title'));
  });

  test('photo: Total Time counts a rest after every piece', () => {
    const r = intervals();
    r.totalTimeInclRestS = 674.4 + 600; // only 5 rests
    const res = C.runChecks(r, { today: TODAY });
    assert.ok(codes(res).includes('rest_total'));
    assert.strictEqual(res.status, 'clean', 'a flag for coaches, not a hold');
  });

  test('photo: only a date more than 2 weeks off is questioned', () => {
    const at = (date) => C.runChecks(read({ date }), { today: TODAY });
    assert.deepStrictEqual(at('Oct 28 2026').issues, []);
    assert.deepStrictEqual(at('Oct 14 2026').issues, [], 'exactly 14 days is fine');
    const old = at('Oct 13 2026');
    assert.strictEqual(old.status, 'clean', 'a flag for coaches, never a block: monitor clocks reset');
    assert.deepStrictEqual(old.issues.map((i) => [i.code, i.level]), [['date_off', 'flag']]);
    assert.ok(/15 days before/.test(old.issues[0].coach) && /asked to confirm/.test(old.issues[0].coach));
    assert.strictEqual(at('Nov 20 2026').issues[0].code, 'date_off', 'a future date too');
    assert.deepStrictEqual(at('Mar 15 2105').issues, [], 'an unreadable year is ignored');
    assert.deepStrictEqual(at('').issues, []);
  });

  test('photo: a 20:00 total is not swapped for the pace-implied 19:59.0 when the title is unreadable', () => {
    const screen = read({ title: 'View Detail', meters_column: 'per_piece', total: { time: '20:00.0', meters: 4890, avg_split: '2:02.6', avg_rate: 30 },
      pieces: [piece('2:00.0', 493, '2:01.7'), piece('2:00.0', 490, '2:02.4'), piece('2:00.0', 490, '2:02.4'), piece('2:00.0', 491, '2:02.1')] });
    const res = C.runChecks(screen, { today: TODAY });
    assert.strictEqual(res.read.totalTimeS, 1200);
    assert.ok(!codes(res).includes('working_time'));
  });

  test('photo: summary row above the line is not a piece, and Total Time with rest is not working time', () => {
    // David's screen, 2026-10-28: 2 x 2000 m. The 4000 m row above the line is the sum of the two rows under it,
    // and the header Total Time (22:45.0) includes rest. The reader had put both in as data.
    const screen = read({
      title: '2x2000m/1:13.5r', date: '2015-11-16', meters_column: 'per_piece',
      total: { time: '22:45.0', meters: 4000, avg_split: '2:32.2', avg_rate: 22 },
      pieces: [piece('20:18.0', 4000, '2:32.2', 22), piece('10:09.0', 2000, '2:32.2', 22), piece('10:09.0', 2000, '2:32.2', 22)],
    });
    const res = C.runChecks(screen, { today: TODAY });
    assert.strictEqual(res.status, 'clean', JSON.stringify(res.issues));
    assert.strictEqual(res.read.pieces.length, 2, 'the subtotal row is gone');
    assert.strictEqual(res.read.totalTimeS, 1218, 'working time, not Total Time');
    assert.strictEqual(res.read.totalTimeInclRestS, 1365);
    assert.deepStrictEqual(codes(res).sort(), ['date_off', 'subtotal_dropped', 'working_time']);
    assert.ok(res.issues.every((i) => i.level === 'note' || i.level === 'flag'));
    // a real mismatch still holds
    const bad = read({ title: '2x2000m/2:00r', meters_column: 'per_piece', total: { time: '19:00.0', meters: 4000, avg_split: '2:32.2', avg_rate: 22 },
      pieces: [piece('10:09.0', 2000, '2:32.2'), piece('10:09.0', 2000, '2:32.2')] });
    assert.strictEqual(C.runChecks(bad, { today: TODAY }).status, 'hold');
    // a single piece with splits is never mistaken for a subtotal
    assert.strictEqual(C.dropSubtotal(read()).dropped, null);
    // and a three-interval screen that merely has a repeated size keeps all its pieces
    assert.strictEqual(C.dropSubtotal(read({ pieces: [piece('2:00.0', 500, '2:00.0'), piece('2:00.0', 500, '2:00.0'), piece('2:00.0', 500, '2:00.0')] })).dropped, null);
    // the prompt says the same
    assert.ok(/summary row above the line/.test(R.PROMPT) && /WORKING time/.test(R.PROMPT));
  });

  test('photo: repeated totals are flagged to coaches only', () => {
    const res = C.runChecks(read(), { today: TODAY, priorTotals: [{ timeS: 480, meters: 2000 }, { timeS: 500, meters: 2000 }] });
    assert.strictEqual(res.status, 'clean', 'still saves');
    assert.deepStrictEqual(res.issues.map((i) => [i.code, i.level, i.coaches]), [['repeat_totals', 'flag', true]]);
    assert.strictEqual(res.issues[0].athlete, '');
    assert.deepStrictEqual(C.runChecks(read(), { today: TODAY, priorTotals: [{ timeS: 480, meters: 1999 }] }).issues, []);
  });

  test('photo: an implausible split is flagged', () => {
    const res = C.runChecks(read({ total: { time: '2:00.0', meters: 2000, avg_split: '0:30.0', avg_rate: 24 }, pieces: [] }), { today: TODAY });
    assert.ok(codes(res).includes('split_implausible'));
  });

  test('photo: a real-shaped cumulative 1500 m detail screen passes', () => {
    // six 250 m splits, cumulative column, total 1500 m in 6:11.4 (from the 2026-10-27 test, numbers rounded)
    const r = read({
      title: '1500m',
      total: { time: '6:11.4', meters: 1500, avg_split: '2:03.8', avg_rate: 29 },
      pieces: [piece('1:01.9', 250, '2:03.8'), piece('1:01.9', 500, '2:03.8'), piece('1:01.9', 750, '2:03.8'), piece('1:01.9', 1000, '2:03.8'), piece('1:01.9', 1250, '2:03.8'), piece('1:01.9', 1500, '2:03.8')],
    });
    const res = C.runChecks(r, { today: TODAY });
    assert.deepStrictEqual(res.issues, [], JSON.stringify(res.issues));
  });

  test('photo: a 20:00 piece with a running clock (4:00, 8:00 ... 20:00) is one piece, not 60 minutes of pieces', () => {
    // from the athlete's 2026-11-03 screen: 20:00.0, 4436 m, per-split meters, clock column running
    const r = read({
      title: '20:00',
      total: { time: '20:00.0', meters: 4436, avg_split: '2:15.2', avg_rate: 27 },
      meters_column: 'per_piece',
      pieces: [piece('4:00.0', 898, '2:13.6', 28), piece('8:00.0', 886, '2:15.4', 27), piece('12:00.0', 885, '2:15.5', 27), piece('16:00.0', 879, '2:16.5', 28), piece('20:00.0', 889, '2:14.9', 28)],
    });
    assert.deepStrictEqual(r.pieces.map((p) => p.timeS), [240, 240, 240, 240, 240], 'checkpoints become split times');
    const res = C.runChecks(r, { today: TODAY });
    assert.deepStrictEqual(res.issues, [], JSON.stringify(res.issues));
    assert.strictEqual(res.status, 'clean');
    assert.strictEqual(R.decumulateTimes([60, 120], 130), null, 'last must be the total');
    assert.strictEqual(R.decumulateTimes([120, 120, 240], 240), null, 'must strictly rise');
    assert.strictEqual(R.decumulateTimes([240], 240), null, 'one row is already the piece');
    // interval rows that are real pieces stay as read
    const iv = read({ title: '4x500m/2:00r', meters_column: 'per_piece', total: { time: '6:40.0', meters: 2000, avg_split: '1:40.0', avg_rate: 28 },
      pieces: [0, 1, 2, 3].map(() => piece('1:40.0', 500, '1:40.0')) });
    assert.deepStrictEqual(iv.pieces.map((p) => p.timeS), [100, 100, 100, 100]);
  });

  // ---- the kept copy (step 6): made-up pixels only, no real photos ----
  const noisy = async (w, h, extra = {}) => {
    const px = Buffer.alloc(w * h * 3);
    for (let i = 0; i < px.length; i++) px[i] = (i * 2654435761 >>> 24) & 255;   // noise: hard to compress
    return sharp(px, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95 })
      .withExif({ IFD0: { Make: 'FakeCam' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '40/1 0/1 0/1' } }).toBuffer();
  };
  test('photo copy: a big noisy phone photo shrinks to about 150 KB with every tag gone', async () => {
    const big = await noisy(3024, 2268);
    assert.ok(big.length > 1_000_000 && (await sharp(big).metadata()).exif, 'the test photo starts big, with EXIF');
    const out = await makeKeepCopy(big);
    assert.ok(out.bytes.length <= TARGET_BYTES, 'size ' + out.bytes.length);
    assert.ok(Math.max(out.width, out.height) <= 1280);
    const meta = await sharp(out.bytes).metadata();
    assert.strictEqual(meta.format, 'jpeg');
    assert.ok(!meta.exif && !meta.xmp && !meta.icc && !out.bytes.includes(Buffer.from('FakeCam')), 'no EXIF, GPS or camera name left');
  });
  test('photo shrink: a phone photo over the reader limit comes down under 3 MB as an upright JPEG with no tags', async () => {
    const big = await noisy(5000, 4000);
    assert.ok(big.length > R.MAX_IMAGE_BYTES, 'the test photo starts over 5 MB: ' + big.length);
    const out = await shrinkForReading(big);
    assert.ok(out.length <= READ_TARGET_BYTES && out.length < R.MAX_IMAGE_BYTES, 'size ' + out.length);
    const meta = await sharp(out).metadata();
    assert.strictEqual(meta.format, 'jpeg');
    assert.ok(Math.max(meta.width, meta.height) <= 2000);
    assert.ok(!meta.exif, 'no tags');
    await assert.rejects(() => shrinkForReading(Buffer.from('not an image')));
  });

  test('photo copy: a rotated phone photo comes out upright', async () => {
    const px = Buffer.alloc(200 * 100 * 3, 128);
    const tilted = await sharp(px, { raw: { width: 200, height: 100, channels: 3 } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const out = await makeKeepCopy(tilted);
    assert.deepStrictEqual([out.width, out.height], [100, 200], 'orientation 6 turns 200x100 upright');
    assert.ok(!(await sharp(out.bytes).metadata()).orientation, 'the tag is gone');
  });
  test('photo copy: small images are not enlarged, bad input throws', async () => {
    const small = await sharp(Buffer.alloc(300 * 200 * 3, 90), { raw: { width: 300, height: 200, channels: 3 } }).png().toBuffer();
    const out = await makeKeepCopy(small);
    assert.deepStrictEqual([out.width, out.height], [300, 200]);
    await assert.rejects(() => makeKeepCopy(Buffer.from('not an image')));
  });
}
