// Tests for apps-script/Code.gs, run with: node --test 'apps-script/test/*.test.mjs'
//
// Code.gs runs inside Google Apps Script, so it is loaded here into a Node vm
// with small fakes for the Apps Script services it touches (UrlFetchApp,
// PropertiesService, SpreadsheetApp, LockService, ContentService). Twitch is
// faked at the HTTP level, so the token/sub checks are exercised exactly as
// written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

const here = new URL('.', import.meta.url);
const SOURCE = readFileSync(new URL('../Code.gs', here), 'utf8');
const CLIENT_ID = 'okrafansclientid0000000000000';
const TOKEN = 'abcdefghijklmnopqrstuvwxyz0123';
const ANSWERS = {
  call_me: 'Okra Enjoyer', faction: 'Horde', gif: 'JIF', socks: 'Never', spider: 'The hero',
  matcha: 'Guard it with your life', one_more: 'Open the next pack', music: 'Metal, EDM, K-pop',
  ghost: 'Greenies.', binder: 'By vibes.', chat: 'I bring snacks.', first_date: 'Raid night.', pitch: 'I carry binders.',
};
// Column of a question's answer in the sheet row (after the 6 fixed columns).
const COL = Object.fromEntries(Object.keys(ANSWERS).map((k, i) => [k, 6 + i]));

function makeEnv({ props = {}, twitch = {} } = {}) {
  const store = { TWITCH_CLIENT_ID: CLIENT_ID, BROADCASTER_LOGIN: 'nikkibreanne', ...props };
  const calls = [];
  const t = {
    validate: { status: 200, body: { client_id: CLIENT_ID, login: 'fan1', user_id: '111', scopes: ['user:read:subscriptions'] } },
    users: { status: 200, body: { data: [{ id: '999', login: 'nikkibreanne' }] } },
    sub: { status: 200, body: { data: [{ broadcaster_id: '999', tier: '1000', is_gift: false }] } },
    ...twitch,
  };
  const rows = [];
  const sheet = {
    getLastRow: () => rows.length,
    appendRow: (r) => { rows.push(r); },
    setFrozenRows() {},
    getRange: (...a) => ({
      getValues: () => rows.slice(a[0] - 1, a[0] - 1 + a[2]).map((r) => [r[a[1] - 1]]),
      setFontWeight() { return this; }, setNumberFormat() { return this; }, insertCheckboxes() { return this; },
    }),
  };
  const sb = {
    console: { error() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => store[k] ?? null, setProperty: (k, v) => { store[k] = v; } }) },
    UrlFetchApp: {
      fetch(url, opts) {
        calls.push({ url, opts });
        const pick = url.includes('/oauth2/validate') ? t.validate : url.includes('/helix/users') ? t.users : url.includes('/helix/subscriptions/user') ? t.sub : null;
        if (!pick) throw new Error('unexpected fetch ' + url);
        return { getResponseCode: () => pick.status, getContentText: () => JSON.stringify(pick.body) };
      },
    },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: () => sheet, insertSheet: () => sheet }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ body: s, setMimeType() { return this; } }) },
  };
  vm.createContext(sb);
  vm.runInContext(SOURCE, sb);
  const post = (obj) => JSON.parse(sb.doPost({ postData: { contents: typeof obj === 'string' ? obj : JSON.stringify(obj) } }).body);
  return { sb, post, rows, store, calls };
}

// Values made inside the vm are from another realm; compare them as plain JSON.
const plain = (x) => JSON.parse(JSON.stringify(x));

const apply = (extra = {}) => ({ action: 'apply', token: TOKEN, adult: true, answers: { ...ANSWERS }, ...extra });

test('status reports the login, sub and applied state', () => {
  const { post } = makeEnv();
  assert.deepEqual(post({ action: 'status', token: TOKEN }), { ok: true, login: 'fan1', subscribed: true, broadcaster: false, applied: false, open: true });
});

test('a subscriber can apply once; the row holds Twitch-verified identity, never the token', () => {
  const { post, rows } = makeEnv();
  assert.deepEqual(post(apply()), { ok: true, login: 'fan1' });
  assert.equal(rows.length, 2); // header + one application
  const row = rows[1];
  assert.deepEqual(plain(row.slice(1, 6)), ['111', 'fan1', 'Tier 1', 'no', false]);
  assert.deepEqual(plain(row.slice(6)), Object.values(ANSWERS));
  assert.ok(!JSON.stringify(rows).includes(TOKEN));
  assert.equal(post(apply()).error, 'already_applied');
  assert.equal(post({ action: 'status', token: TOKEN }).applied, true);
});

test('identity comes from Twitch, not from the request body', () => {
  const { post, rows } = makeEnv();
  post(apply({ user_id: '666', login: 'impostor' }));
  assert.equal(rows[1][1], '111');
  assert.equal(rows[1][2], 'fan1');
});

test('non-subscribers are refused (Twitch answers 404)', () => {
  const { post, rows } = makeEnv({ twitch: { sub: { status: 404, body: { error: 'Not Found' } } } });
  assert.equal(post({ action: 'status', token: TOKEN }).subscribed, false);
  assert.equal(post(apply()).error, 'not_subscribed');
  assert.equal(rows.length, 1); // header only
});

test('the broadcaster is let in without a sub check, as the one special case', () => {
  const { post, rows, calls } = makeEnv({ twitch: {
    validate: { status: 200, body: { client_id: CLIENT_ID, login: 'nikkibreanne', user_id: '999', scopes: ['user:read:subscriptions'] } },
    sub: { status: 404, body: {} }, // Twitch has no self-sub; must not be consulted
  } });
  assert.deepEqual(post({ action: 'status', token: TOKEN }), { ok: true, login: 'nikkibreanne', subscribed: true, broadcaster: true, applied: false, open: true });
  assert.equal(post(apply()).ok, true);
  assert.deepEqual(plain(rows[1].slice(1, 5)), ['999', 'nikkibreanne', 'Broadcaster', 'no']);
  assert.equal(calls.filter((c) => c.url.includes('/subscriptions/user')).length, 0);
});

test('only the broadcaster is special: another non-sub is still refused', () => {
  const { post } = makeEnv({ twitch: { sub: { status: 404, body: {} } } });
  const r = post({ action: 'status', token: TOKEN });
  assert.equal(r.subscribed, false);
  assert.equal(r.broadcaster, false);
  assert.equal(post(apply()).error, 'not_subscribed');
});

test('a token issued to a different Twitch app is rejected', () => {
  const { post } = makeEnv({ twitch: { validate: { status: 200, body: { client_id: 'someoneelse', login: 'fan1', user_id: '111', scopes: ['user:read:subscriptions'] } } } });
  assert.equal(post(apply()).error, 'login_expired');
});

test('an invalid or expired token is rejected', () => {
  const { post } = makeEnv({ twitch: { validate: { status: 401, body: { status: 401 } } } });
  assert.equal(post(apply()).error, 'login_expired');
});

test('a token without the subscriptions scope is rejected', () => {
  const { post } = makeEnv({ twitch: { validate: { status: 200, body: { client_id: CLIENT_ID, login: 'fan1', user_id: '111', scopes: [] } } } });
  assert.equal(post(apply()).error, 'login_expired');
});

test('malformed tokens never reach Twitch', () => {
  const { post, calls } = makeEnv();
  for (const token of [undefined, '', 'short', 'has spaces in it but is long enough', 'x'.repeat(65), 'abc/def../..%00xxxxxxxxxxxxxxxx']) {
    assert.equal(post({ action: 'apply', token }).error, 'login_expired');
  }
  assert.equal(calls.length, 0);
});

test('bad requests are refused', () => {
  const { post } = makeEnv();
  assert.equal(post('not json').error, 'bad_request');
  assert.equal(post({ action: 'delete', token: TOKEN }).error, 'bad_request');
  assert.equal(post(JSON.stringify({ action: 'apply', token: TOKEN, pad: 'x'.repeat(20001) })).error, 'bad_request');
});

test('a Twitch error is a server error, not a silent "not subscribed"', () => {
  const { post } = makeEnv({ twitch: { sub: { status: 500, body: {} } } });
  assert.equal(post(apply()).error, 'server_error');
});

test('the 18+ confirmation is required', () => {
  const { post } = makeEnv();
  assert.deepEqual(post(apply({ adult: false })), { ok: false, error: 'invalid_answers', field: 'adult' });
  assert.deepEqual(post(apply({ adult: 'true' })), { ok: false, error: 'invalid_answers', field: 'adult' });
});

test('every question is required, and an empty answer names the field', () => {
  const { post } = makeEnv();
  for (const id of Object.keys(ANSWERS)) {
    assert.deepEqual(post(apply({ answers: { ...ANSWERS, [id]: '' } })), { ok: false, error: 'invalid_answers', field: id });
  }
});

test('answers are validated: required, length, type and choice options', () => {
  const { post } = makeEnv();
  assert.equal(post(apply({ answers: { ...ANSWERS, pitch: '   ' } })).field, 'pitch');
  assert.equal(post(apply({ answers: { ...ANSWERS, call_me: 'x'.repeat(61) } })).field, 'call_me');
  assert.equal(post(apply({ answers: { ...ANSWERS, music: { evil: true } } })).field, 'music');
  assert.equal(post(apply({ answers: { ...ANSWERS, faction: 'Scourge' } })).field, 'faction');
  assert.equal(post(apply({ answers: null })).error, 'invalid_answers');
});

test('spreadsheet formulas are stored as text', () => {
  const { post, rows } = makeEnv();
  post(apply({ answers: { ...ANSWERS, call_me: '=IMPORTXML("http://x","//a")', music: '+1', ghost: '@me', binder: '-2' } }));
  assert.equal(rows[1][COL.call_me], `'=IMPORTXML("http://x","//a")`);
  assert.equal(rows[1][COL.music], "'+1");
  assert.equal(rows[1][COL.ghost], "'@me");
  assert.equal(rows[1][COL.binder], "'-2");
});

test('control characters are stripped and whitespace trimmed', () => {
  const { post, rows } = makeEnv();
  post(apply({ answers: { ...ANSWERS, pitch: '  line one\r\nline two\u0007  ' } }));
  assert.equal(rows[1][COL.pitch], 'line one\nline two');
});

test('APPLICATIONS_OPEN=false closes applications but status still works', () => {
  const { post, rows } = makeEnv({ props: { APPLICATIONS_OPEN: 'false' } });
  assert.equal(post({ action: 'status', token: TOKEN }).open, false);
  assert.equal(post(apply()).error, 'closed');
  assert.equal(rows.length, 1);
});

test('unconfigured script says so', () => {
  const { post } = makeEnv({ props: { TWITCH_CLIENT_ID: null } });
  assert.equal(post(apply()).error, 'not_configured');
});

test('the channel id is looked up once and remembered', () => {
  const { post, calls, store } = makeEnv();
  post({ action: 'status', token: TOKEN });
  post({ action: 'status', token: TOKEN });
  assert.equal(calls.filter((c) => c.url.includes('/helix/users')).length, 1);
  assert.equal(store['broadcaster_id:nikkibreanne'], '999');
  const sub = calls.find((c) => c.url.includes('/subscriptions/user'));
  assert.match(sub.url, /broadcaster_id=999&user_id=111$/);
  assert.equal(sub.opts.headers['Client-Id'], CLIENT_ID);
});

test('doGet is a health check that reveals nothing', () => {
  const { sb } = makeEnv();
  assert.deepEqual(JSON.parse(sb.doGet().body), { ok: true, service: 'okrafans-apply', configured: true });
});

test('FIELDS in Code.gs match _data/application.yml', () => {
  const yml = JSON.parse(execFileSync('ruby', ['-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.safe_load(File.read(ARGV[0])))',
    new URL('../../_data/application.yml', here).pathname]));
  const { sb } = makeEnv();
  const fields = plain(vm.runInContext('FIELDS', sb));
  assert.deepEqual(
    yml.questions.map((q) => ({ id: q.id, max: q.max, required: q.required, options: q.options ?? null })),
    fields.map((f) => ({ id: f.id, max: f.max, required: f.required, options: f.options ?? null })),
  );
  assert.deepEqual(yml.questions.map((q) => q.label), fields.map((f) => f.label));
});
