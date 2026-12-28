/**
 * OKRAFANS Boyfriend Application — Google Apps Script backend.
 *
 * Deployed as a web app bound to a private Google Sheet. The okrafans.com
 * /apply/ page logs the visitor in with Twitch (implicit flow, public client —
 * there is no client secret anywhere) and POSTs their Twitch token here. This
 * script is the only trusted piece:
 *
 *   1. asks Twitch who the token belongs to, and that it was issued to OUR app
 *      (never trusts a user id or login sent by the browser);
 *   2. asks Twitch whether that account currently subscribes to the channel
 *      (the channel owner is the one exception, and is always let in);
 *   3. allows one application per Twitch account, validates every answer, and
 *      appends one row. The token itself is never stored.
 *
 * Script properties (Project Settings → Script properties):
 *   TWITCH_CLIENT_ID   the Client ID of the okrafans Twitch app (public value)
 *   BROADCASTER_LOGIN  the channel whose subs may apply, e.g. nikkibreanne
 *                      (point it at a channel you sub to while testing)
 *   APPLICATIONS_OPEN  optional; "false" closes applications without a redeploy
 *
 * The questions below must match _data/application.yml in the site repo —
 * apps-script/test/code.test.mjs checks that they do.
 */

var FIELDS = [
  { id: "call_me", label: "What should Nikki call you?", max: 60, required: true },
  { id: "faction", label: "Horde or Alliance?", max: 20, required: true, options: ["Horde","Alliance"] },
  { id: "gif", label: "How do you pronounce GIF?", max: 20, required: true, options: ["JIF","GIF"] },
  { id: "socks", label: "Socks in bed?", max: 60, required: true, options: ["Always","Never","One foot out for temperature control"] },
  { id: "spider", label: "There's a spider on the wall. You are…", max: 60, required: true, options: ["The hero","The negotiator","Already in the car"] },
  { id: "matcha", label: "Her matcha is three days old. You…", max: 60, required: true, options: ["Toss it","Guard it with your life","Drink it to prove your love"] },
  { id: "one_more", label: "It's hour 30 of the stream and she says “one more pack.” You…", max: 60, required: true, options: ["Open the next pack","Make fresh matcha","Say goodnight and accept the ban"] },
  { id: "music", label: "Name your three favourite music genres.", max: 200, required: true },
  { id: "ghost", label: "Ghost is reviewing your application. What's your bribe?", max: 200, required: true },
  { id: "binder", label: "Describe your card binder organisation system.", max: 600, required: true },
  { id: "chat", label: "Chat is her longest relationship. Why will they approve of you?", max: 600, required: true },
  { id: "first_date", label: "Plan the perfect first date.", max: 1000, required: true },
  { id: "pitch", label: "Closing argument. Why you?", max: 1000, required: true }
];

var SHEET_NAME = 'Applications';
var FIXED_HEADERS = ['Submitted', 'Twitch ID', 'Twitch login', 'Sub tier', 'Gifted sub', 'Selected'];
var MAX_BODY = 20000;
var SCOPE = 'user:read:subscriptions';

function doGet() {
  // Health check only: confirms the deployment answers. Reveals nothing about the sheet.
  var p = PropertiesService.getScriptProperties();
  return json_({ ok: true, service: 'okrafans-apply', configured: !!(p.getProperty('TWITCH_CLIENT_ID') && p.getProperty('BROADCASTER_LOGIN')) });
}

function doPost(e) {
  try {
    return json_(handle_(e));
  } catch (err) {
    console.error(err && err.stack || err);
    return json_({ ok: false, error: 'server_error' });
  }
}

function handle_(e) {
  var props = PropertiesService.getScriptProperties();
  var clientId = props.getProperty('TWITCH_CLIENT_ID');
  var channel = (props.getProperty('BROADCASTER_LOGIN') || '').toLowerCase();
  if (!clientId || !channel) return { ok: false, error: 'not_configured' };
  var open = props.getProperty('APPLICATIONS_OPEN') !== 'false';

  if (!e || !e.postData || typeof e.postData.contents !== 'string' || e.postData.contents.length > MAX_BODY) {
    return { ok: false, error: 'bad_request' };
  }
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (_) { return { ok: false, error: 'bad_request' }; }
  if (!req || (req.action !== 'status' && req.action !== 'apply')) return { ok: false, error: 'bad_request' };
  if (typeof req.token !== 'string' || !/^[A-Za-z0-9]{20,64}$/.test(req.token)) return { ok: false, error: 'login_expired' };

  var who = validateToken_(req.token, clientId);
  if (!who) return { ok: false, error: 'login_expired' };
  if ((who.scopes || []).indexOf(SCOPE) === -1) return { ok: false, error: 'login_expired' };

  var broadcasterId = broadcasterId_(channel, req.token, clientId);
  if (!broadcasterId) return { ok: false, error: 'server_error' };
  // The one special case: the channel owner can't subscribe to their own
  // channel, so they're let through without asking Twitch about a sub.
  var isBroadcaster = String(who.user_id) === String(broadcasterId);
  var sub = isBroadcaster ? { tier: 'broadcaster', is_gift: false }
                          : checkSub_(broadcasterId, who.user_id, req.token, clientId);
  if (sub === undefined) return { ok: false, error: 'server_error' };

  var sheet = sheet_();
  var applied = findRow_(sheet, who.user_id) > 0;

  if (req.action === 'status') {
    return { ok: true, login: who.login, subscribed: !!sub, broadcaster: isBroadcaster, applied: applied, open: open };
  }

  // action === 'apply'
  if (!open) return { ok: false, error: 'closed' };
  if (!sub) return { ok: false, error: 'not_subscribed' };
  if (applied) return { ok: false, error: 'already_applied' };
  if (req.adult !== true) return { ok: false, error: 'invalid_answers', field: 'adult' };

  var answers = req.answers;
  if (!answers || typeof answers !== 'object') return { ok: false, error: 'invalid_answers' };
  var row = [new Date(), String(who.user_id), who.login, tierName_(sub.tier), sub.is_gift ? 'yes' : 'no', false];
  for (var i = 0; i < FIELDS.length; i++) {
    var f = FIELDS[i];
    var v = clean_(answers[f.id], f.max);
    if (v === null) return { ok: false, error: 'invalid_answers', field: f.id };
    if (f.required && !v) return { ok: false, error: 'invalid_answers', field: f.id };
    if (f.options && v && f.options.indexOf(v) === -1) return { ok: false, error: 'invalid_answers', field: f.id };
    row.push(v);
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    if (findRow_(sheet, who.user_id) > 0) return { ok: false, error: 'already_applied' };
    sheet.appendRow(row);
    sheet.getRange(sheet.getLastRow(), FIXED_HEADERS.indexOf('Selected') + 1).insertCheckboxes();
  } finally {
    lock.releaseLock();
  }
  return { ok: true, login: who.login };
}

/** Twitch: who owns this token, and was it issued to our app? null if not. */
function validateToken_(token, clientId) {
  var r = UrlFetchApp.fetch('https://id.twitch.tv/oauth2/validate', {
    headers: { Authorization: 'OAuth ' + token }, muteHttpExceptions: true
  });
  if (r.getResponseCode() !== 200) return null;
  var v = JSON.parse(r.getContentText());
  if (!v || v.client_id !== clientId || !v.user_id || !v.login) return null;
  return v;
}

/** The channel's numeric id, looked up once and remembered. */
function broadcasterId_(login, token, clientId) {
  var props = PropertiesService.getScriptProperties();
  var key = 'broadcaster_id:' + login;
  var cached = props.getProperty(key);
  if (cached) return cached;
  var r = UrlFetchApp.fetch('https://api.twitch.tv/helix/users?login=' + encodeURIComponent(login), {
    headers: { Authorization: 'Bearer ' + token, 'Client-Id': clientId }, muteHttpExceptions: true
  });
  if (r.getResponseCode() !== 200) return null;
  var data = JSON.parse(r.getContentText()).data || [];
  if (!data.length) return null;
  props.setProperty(key, data[0].id);
  return data[0].id;
}

/** Twitch "Check User Subscription": the sub object, null if not subscribed, undefined on error. */
function checkSub_(broadcasterId, userId, token, clientId) {
  var url = 'https://api.twitch.tv/helix/subscriptions/user?broadcaster_id=' + encodeURIComponent(broadcasterId) +
            '&user_id=' + encodeURIComponent(userId);
  var r = UrlFetchApp.fetch(url, {
    headers: { Authorization: 'Bearer ' + token, 'Client-Id': clientId }, muteHttpExceptions: true
  });
  var code = r.getResponseCode();
  if (code === 404) return null;
  if (code !== 200) return undefined;
  var data = JSON.parse(r.getContentText()).data || [];
  return data.length ? data[0] : null;
}

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    var headers = FIXED_HEADERS.concat(FIELDS.map(function (f) { return f.label; }));
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.getRange('B:B').setNumberFormat('@'); // Twitch ids stay text
  }
  return sheet;
}

/** Row number holding this Twitch id, or 0. */
function findRow_(sheet, userId) {
  var last = sheet.getLastRow();
  if (last < 2) return 0;
  var ids = sheet.getRange(2, 2, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(userId)) return i + 2;
  }
  return 0;
}

/**
 * Normalise one answer. Returns '' for missing, null if it is not a string or
 * is too long. Anything a spreadsheet would read as a formula is stored as text.
 */
function clean_(v, max) {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') return null;
  v = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (v.length > max) return null;
  if (/^[=+\-@]/.test(v)) v = "'" + v;
  return v;
}

function tierName_(tier) {
  return { '1000': 'Tier 1', '2000': 'Tier 2', '3000': 'Tier 3', broadcaster: 'Broadcaster' }[tier] || String(tier || '');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
