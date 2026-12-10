var SHEET = "board";
var DAILY = "daily";
var CH = "ch";
var USERS = "users";
var MAX_USERS = 300;
var MAX_MEMBERS = 8;
var SALT = "manjiz-v1";
var CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
var PTS_FROM_NUM = 20261208;
var PTS_CUTOFF_MS = Date.UTC(2026, 11, 10, 18, 25, 0);
function dayNum_(d) {
  var p = String(d || "").split("-");
  if (p.length !== 3) return 0;
  return (Number(p[0]) || 0) * 10000 + (Number(p[1]) || 0) * 100 + (Number(p[2]) || 0);
}

function ss_() {
  return SpreadsheetApp.getActive();
}

function sheetMake_(name, header) {
  var s = ss_().getSheetByName(name);
  if (!s) {
    s = ss_().insertSheet(name);
  }
  if (s.getLastRow() === 0) {
    s.appendRow(header);
  }
  return s;
}

function getSheet_() {
  return sheetMake_(SHEET, ["id", "name", "juz", "week", "wk", "all", "t"]);
}

function rows_(name) {
  var s = ss_().getSheetByName(name);
  if (!s || s.getLastRow() < 2) {
    return [];
  }
  return s.getRange(2, 1, s.getLastRow() - 1, s.getLastColumn()).getValues();
}

function out_(o) {
  var t = ContentService.createTextOutput(JSON.stringify(o));
  t.setMimeType(ContentService.MimeType.JSON);
  return t;
}

function cleanText_(s, max) {
  var t = String(s || "");
  t = t.replace(/[<>&=+@]/g, "");
  t = t.replace(/\s+/g, " ");
  return t.trim().slice(0, max);
}

function num_(v, max) {
  var n = Math.floor(Number(v) || 0);
  return Math.max(0, Math.min(max, n));
}

function split_(v) {
  var t = String(v || "");
  if (!t) {
    return [];
  }
  return t.split(",");
}

function handle_(id) {
  var b = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, SALT + String(id));
  var o = "";
  for (var i = 0; i < 4; i++) {
    var v = (b[i] + 256) % 256;
    o += ("0" + v.toString(16)).slice(-2);
  }
  return o;
}

function unames_() {
  var rows = rows_(USERS);
  var m = {};
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (String(r[0]) === "id" || !r[1]) {
      continue;
    }
    m[String(r[0])] = { u: String(r[2] || r[1]), k: String(r[1]), h: handle_(r[0]) };
  }
  return m;
}

function doGet(e) {
  var p = e.parameter || {};
  var a = p.a;
  if (a === "top") {
    return out_(top_(p));
  }
  if (a === "ver") {
    return out_({ ok: true, v: 4 });
  }
  if (a === "clist") {
    return out_(clist_(p));
  }
  if (a === "ufind") {
    return out_(ufind_(p));
  }
  if (a === "cmine") {
    return out_(cmine_(p));
  }
  if (a === "ureg" || a === "lec" || a === "cnew" || a === "cjoin" || a === "cleave" || a === "cdecline" || a === "ckick") {
    var lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      if (a === "ureg") {
        return out_(ureg_(p));
      }
      return out_(cact_(a, p));
    } finally {
      lock.releaseLock();
    }
  }
  return out_({ ok: true });
}

function top_(p) {
  var rows = rows_(SHEET);
  var weekRaw = String(p.week || "");
  var week = "w" + weekRaw;
  var wkFrom = Math.max(PTS_FROM_NUM, dayNum_(weekRaw) || PTS_FROM_NUM);
  var me = String(p.id || "");
  var drows = rows_(DAILY);
  var dAll = {}, dWk = {};
  for (var j = 0; j < drows.length; j++) {
    var dr = drows[j];
    var dStr = String(dr[1] || "");
    if (dStr.indexOf("d") !== 0) continue;
    var dn = dayNum_(dStr.slice(1));
    if (dn < PTS_FROM_NUM) continue;
    var pts = (Number(dr[2]) || 0) * 2;
    var uid = String(dr[0]);
    dAll[uid] = (dAll[uid] || 0) + pts;
    if (dn >= wkFrom) dWk[uid] = (dWk[uid] || 0) + pts;
  }
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (String(r[0]) === "id" || isNaN(Number(r[5]))) {
      continue;
    }
    var uid2 = String(r[0]);
    var ts = new Date(r[6]).getTime();
    var stale = isNaN(ts) || ts < PTS_CUTOFF_MS;
    list.push({
      name: r[1],
      juz: r[2],
      all: stale ? (dAll[uid2] || 0) : r[5],
      wk: stale ? (dWk[uid2] || 0) : (String(r[3]) === week ? r[4] : 0),
      me: uid2 === me
    });
  }
  list.sort(function (a, b) {
    return b.all - a.all;
  });
  return { list: list };
}

function ufind_(p) {
  var q = String(p.q || "").toLowerCase().trim();
  var me = String(p.id || "");
  var us = unames_();
  var list = [];
  if (q.length < 1) {
    return { list: list };
  }
  for (var id in us) {
    if (id === me) {
      continue;
    }
    if (us[id].k.indexOf(q) >= 0) {
      list.push({ u: us[id].u, h: us[id].h });
    }
    if (list.length >= 10) {
      break;
    }
  }
  return { list: list };
}

function ureg_(p) {
  var id = String(p.id || "");
  var u = String(p.u || "").trim();
  if (id.length < 8 || id.length > 40) {
    return { error: "bad id" };
  }
  if (!/^[A-Za-z0-9_.\u0600-\u06FF]{3,20}$/.test(u)) {
    return { error: "bad name" };
  }
  var key = u.toLowerCase();
  var s = sheetMake_(USERS, ["id", "key", "username", "t"]);
  var rows = s.getRange(1, 1, s.getLastRow(), 3).getValues();
  var row = 0;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][1]) === key && String(rows[i][0]) !== id) {
      return { error: "taken" };
    }
    if (String(rows[i][0]) === id) {
      row = i + 1;
    }
  }
  if (row) {
    s.getRange(row, 2, 1, 3).setValues([[key, u, new Date()]]);
  } else {
    s.appendRow([id, key, u, new Date()]);
  }
  return { ok: true, u: u };
}

function cmine_(p) {
  var me = String(p.id || "");
  var days = String(p.days || "").split(",");
  var us = unames_();
  var dmap = {};
  var drows = rows_(DAILY);
  for (var i = 0; i < drows.length; i++) {
    dmap[String(drows[i][0]) + "|" + String(drows[i][1])] = Number(drows[i][2]) || 0;
  }
  var rows = rows_(CH);
  var list = [];
  for (var k = 0; k < rows.length; k++) {
    var r = rows[k];
    var mem = split_(r[3]);
    var inv = split_(r[4]);
    var inMem = mem.indexOf(me) >= 0;
    if (!inMem && inv.indexOf(me) < 0) {
      continue;
    }
    var members = [];
    for (var j = 0; j < mem.length; j++) {
      var u = us[mem[j]];
      if (!u) {
        continue;
      }
      var d = {};
      for (var x = 0; x < days.length; x++) {
        if (days[x]) {
          d[days[x]] = dayNum_(days[x]) >= PTS_FROM_NUM ? (dmap[mem[j] + "|d" + days[x]] || 0) : 0;
        }
      }
      members.push({ name: u.u, h: u.h, me: mem[j] === me, d: d });
    }
    list.push({ code: String(r[0]), title: String(r[1]), vis: String(r[6] || "pri"), pending: !inMem, owner: String(r[2]) === me, members: members });
  }
  return { list: list };
}

function clist_(p) {
  var me = String(p.id || "");
  var us = unames_();
  var rows = rows_(CH);
  var now = new Date().getTime();
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var mem = split_(r[3]);
    if (!mem.length) {
      continue;
    }
    var t = new Date(r[5]).getTime();
    if (isNaN(t) || now - t > 30 * 86400000) {
      continue;
    }
    var vis = String(r[6] || "pri") === "pub" ? "pub" : "pri";
    var o = us[String(r[2])];
    var item = { title: String(r[1]), vis: vis, n: mem.length, owner: o ? o.u : "", mine: mem.indexOf(me) >= 0, t: t };
    if (vis === "pub") {
      item.code = String(r[0]);
    } else {
      item.ref = handle_(String(r[0]));
    }
    list.push(item);
  }
  list.sort(function (a, b) {
    return b.t - a.t;
  });
  return { list: list.slice(0, 40) };
}

function chFind_(code) {
  var s = ss_().getSheetByName(CH);
  if (!s || s.getLastRow() < 2) {
    return 0;
  }
  var col = s.getRange(1, 1, s.getLastRow(), 1).getValues();
  for (var i = 1; i < col.length; i++) {
    if (String(col[i][0]) === code) {
      return i + 1;
    }
  }
  return 0;
}

function cact_(a, p) {
  var id = String(p.id || "");
  var us = unames_();
  if (!us[id]) {
    return { error: "join first" };
  }
  if (a === "lec") {
    var day = String(p.day || "");
    if (!/^\d{4}-\d{1,2}-\d{1,2}$/.test(day)) {
      return { error: "bad day" };
    }
    daily_(id, day, num_(p.n, 500));
    return { ok: true };
  }
  if (a === "cnew") {
    var s = sheetMake_(CH, ["code", "title", "owner", "members", "invited", "created", "vis"]);
    var code = "";
    do {
      code = "";
      for (var k = 0; k < 5; k++) {
        code += CODE_CHARS.charAt(Math.floor(Math.random() * CODE_CHARS.length));
      }
    } while (chFind_(code));
    var hs = split_(p.inv);
    var inv = [];
    for (var uid in us) {
      if (uid !== id && hs.indexOf(us[uid].h) >= 0) {
        inv.push(uid);
      }
    }
    var title = cleanText_(p.title, 30) || "تحدي المحاضرات";
    var vis = String(p.vis) === "pub" ? "pub" : "pri";
    s.appendRow([code, title, id, id, inv.join(","), new Date(), vis]);
    return { ok: true, code: code };
  }
  var code2 = String(p.code || "").toUpperCase().trim();
  var row = chFind_(code2);
  if (!row) {
    return { error: "no code" };
  }
  if (p.ref && handle_(code2) !== String(p.ref)) {
    return { error: "wrong code" };
  }
  var sh = ss_().getSheetByName(CH);
  var r = sh.getRange(row, 1, 1, 6).getValues()[0];
  var mem = split_(r[3]);
  var inv2 = split_(r[4]);
  if (a === "cjoin") {
    if (mem.indexOf(id) < 0) {
      if (mem.length >= MAX_MEMBERS) {
        return { error: "full" };
      }
      mem.push(id);
    }
    inv2 = inv2.filter(function (x) {
      return x !== id;
    });
  } else if (a === "ckick") {
    if (String(r[2]) !== id) {
      return { error: "not owner" };
    }
    var th = String(p.target || "");
    var tid = "";
    for (var uid2 in us) {
      if (us[uid2].h === th) {
        tid = uid2;
        break;
      }
    }
    if (!tid || tid === id) {
      return { error: "bad target" };
    }
    mem = mem.filter(function (x) {
      return x !== tid;
    });
    inv2 = inv2.filter(function (x) {
      return x !== tid;
    });
  } else {
    mem = mem.filter(function (x) {
      return x !== id;
    });
    inv2 = inv2.filter(function (x) {
      return x !== id;
    });
  }
  if (mem.length === 0) {
    sh.deleteRow(row);
    return { ok: true };
  }
  sh.getRange(row, 4, 1, 2).setValues([[mem.join(","), inv2.join(",")]]);
  return { ok: true, code: code2 };
}

function daily_(id, day, n) {
  var s = sheetMake_(DAILY, ["id", "day", "n", "t"]);
  var key = "d" + day;
  var col = s.getRange(1, 1, s.getLastRow(), 2).getValues();
  var row = 0;
  for (var i = 1; i < col.length; i++) {
    if (String(col[i][0]) === id && String(col[i][1]) === key) {
      row = i + 1;
    }
  }
  if (row) {
    s.getRange(row, 3, 1, 2).setValues([[n, new Date()]]);
  } else {
    s.appendRow([id, key, n, new Date()]);
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var d = JSON.parse(e.postData.contents);
    var s = getSheet_();
    var id = String(d.id || "");
    if (id.length < 8 || id.length > 40) {
      return out_({ error: "bad id" });
    }
    var col = s.getRange(1, 1, s.getLastRow(), 1).getValues();
    var row = 0;
    for (var i = 0; i < col.length; i++) {
      if (String(col[i][0]) === id) {
        row = i + 1;
      }
    }
    if (d.a === "leave") {
      if (row > 1) {
        s.deleteRow(row);
      }
      return out_({ ok: true });
    }
    var name = cleanText_(d.name, 20);
    if (d.a !== "score" || name.length < 2) {
      return out_({ error: "bad data" });
    }
    var vals = [
      id,
      name,
      num_(d.juz, 30),
      "w" + String(d.week || "").slice(0, 12),
      num_(d.wk, 100000),
      num_(d.all, 1000000),
      new Date()
    ];
    if (row > 1) {
      s.getRange(row, 1, 1, 7).setValues([vals]);
    } else {
      s.appendRow(vals);
    }
    var n = s.getLastRow() - 1;
    if (n > MAX_USERS) {
      var all = s.getRange(2, 1, n, 7).getValues();
      all.sort(function (a, b) {
        return b[5] - a[5];
      });
      all = all.slice(0, MAX_USERS);
      s.getRange(2, 1, n, 7).clearContent();
      s.getRange(2, 1, all.length, 7).setValues(all);
    }
    return out_({ ok: true });
  } finally {
    lock.releaseLock();
  }
}
