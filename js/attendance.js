/* ============================================================
   Ujjawal बालमित्र — Phase 3: सत्र-वार उपस्थिति और केंद्र रिपोर्टिंग
   (Session-wise Attendance & Centre Reporting) v1.12

   - सत्र प्रबंधन (Session Management) — स्थायी Session IDs
   - सत्र नामांकन/पात्रता (enrolment rules)
   - उपस्थिति रिकॉर्ड (PRESEnt/ABSENT/EXCUSED) + सुधार इतिहास
   - उपस्थिति प्रतिशत (स्पष्ट सूत्र + N/A)
   - साप्ताहिक (सोम–रवि) और मासिक रिपोर्ट
   - FOLLOW-UP REQUIRED (सहायक स्मरण)

   सिद्धांत: उपस्थिति और सीखने की प्रगति पूर्णतः स्वतंत्र —
   कोई स्वतः उपस्थिति नहीं, कोई उपस्थिति-आधारित कौशल अद्यतन नहीं।
   ============================================================ */
(function (global) {
  'use strict';

  var SESSION_STATUSES = ['SCHEDULED', 'CONDUCTED', 'CANCELLED'];
  var ATTENDANCE_STATUSES = ['PRESENT', 'ABSENT', 'EXCUSED'];
  var ATT_HI = { PRESENT: 'उपस्थित', ABSENT: 'अनुपस्थित', EXCUSED: 'अनुपस्थिति स्वीकृत' };

  function pad4(n) { var s = String(n); while (s.length < 4) s = '0' + s; return s; }
  function yearNow() { return String(new Date().getFullYear()).slice(-2); }

  function nextId(store, key, prefix, field) {
    var max = 0;
    (store[key] || []).forEach(function (r) {
      var m = new RegExp('^' + prefix + '-(\\d{2})-(\\d{4})$').exec(r[field] || '');
      if (m) {
        var seq = parseInt(m[2], 10);
        if (m[1] === yearNow() && seq > max) max = seq;
        if (m[1] !== yearNow() && max === 0) max = max; /* वर्ष-आधारित क्रम */
      }
    });
    /* वर्ष-वार क्रम */
    var yearMax = 0;
    (store[key] || []).forEach(function (r) {
      var m = new RegExp('^' + prefix + '-(\\d{2})-(\\d{4})$').exec(r[field] || '');
      if (m && m[1] === yearNow()) {
        var seq = parseInt(m[2], 10);
        if (seq > yearMax) yearMax = seq;
      }
    });
    var next = yearMax + 1;
    while ((store[key] || []).some(function (r) {
      return r[field] === prefix + '-' + yearNow() + '-' + pad4(next);
    })) { next++; }
    return prefix + '-' + yearNow() + '-' + pad4(next);
  }

  /* ---------- तिथि सहायक ---------- */
  function ymd(dateObj) {
    var d = new Date(dateObj);
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  function mondayOf(dateStr) {
    var d = new Date(dateStr + 'T00:00:00');
    var day = d.getDay(); /* 0=रवि */
    var diff = (day === 0 ? 6 : day - 1);
    d.setDate(d.getDate() - diff);
    return ymd(d);
  }
  function monthOf(dateStr) { return String(dateStr).slice(0, 7); }

  /* ---------- सत्र प्रबंधन ---------- */
  function createSession(store, spec) {
    /* spec: { centreId, date, startTime, endTime, teacherId, className, moduleId, topic, status, createdBy } */
    if (!spec.date) return { ok: false, reason: 'सत्र की तिथि आवश्यक है' };
    if (SESSION_STATUSES.indexOf(spec.status || 'SCHEDULED') === -1) return { ok: false, reason: 'अमान्य सत्र स्थिति' };
    if (!store.classSessions) store.classSessions = [];
    var rec = {
      sessionId: nextId(store, 'classSessions', 'SES', 'sessionId'),
      centreId: spec.centreId || '',
      date: spec.date,
      startTime: spec.startTime || '',
      endTime: spec.endTime || '',
      teacherId: spec.teacherId || '',
      className: spec.className || '',
      moduleId: spec.moduleId || '',
      topic: spec.topic || '',
      status: spec.status || 'SCHEDULED',
      createdAt: Date.now(),
      createdBy: spec.createdBy || '',
      updatedAt: Date.now(),
      updatedBy: ''
    };
    store.classSessions.push(rec);
    return { ok: true, session: rec };
  }

  function updateSession(store, sessionId, patch, by) {
    var rec = null;
    (store.classSessions || []).forEach(function (s) { if (s.sessionId === sessionId) rec = s; });
    if (!rec) return { ok: false, reason: 'सत्र नहीं मिला' };
    ['date', 'startTime', 'endTime', 'teacherId', 'className', 'moduleId', 'topic', 'status'].forEach(function (k) {
      if (typeof patch[k] !== 'undefined') rec[k] = patch[k];
    });
    if (SESSION_STATUSES.indexOf(rec.status) === -1) return { ok: false, reason: 'अमान्य स्थिति' };
    rec.updatedAt = Date.now();
    rec.updatedBy = by || '';
    /* संपादन पर डुप्लिकेट रिकॉर्ड नहीं बनते — वही sessionId यथावत */
    return { ok: true, session: rec };
  }

  /* ---------- नामांकन / पात्रता ---------- */
  /* नियम: केंद्र मेल खाए, सत्र-तिथि नामांकन-तिथि के बाद हो,
     और सत्र में कक्षा/समूह निर्धारित हो तो बच्चा उसी कक्षा/समूह का हो
     (v1.13 सुधार: Phase 3 Section 4 — सही बच्चे ही रजिस्टर में आएँ) */
  function childEligible(child, session) {
    if (!child || !session) return false;
    if (session.centreId && child.centreId && session.centreId !== child.centreId) return false;
    var enrol = child.enrolledAt || child.createdAt || 0;
    if (typeof enrol === 'number') {
      var e = ymd(enrol);
      if (session.date < e) return false;
    }
    /* कक्षा/समूह: सत्र में निर्धारित हो तो केवल वही बच्चे; खाली = सभी */
    var grp = String(session.className || '').trim();
    if (grp) {
      var cg = String(child.className || '').trim();
      if (cg !== grp) return false;
    }
    return true;
  }

  function eligibleChildren(store, session) {
    return (store.profiles || []).filter(function (p) {
      return p.active !== false && childEligible(p, session);
    });
  }

  /* ऐतिहासिक संरक्षण: जिस सत्र में उपस्थिति रिकॉर्ड पहले से मौजूद है,
     वह गणना में बना रहे — पुरानी उपस्थिति कभी न बदले (v1.13) */
  function hasAttendanceRecord(store, sessionId, child) {
    return !!findAttendance(store, sessionId, child.studentId || child.id);
  }

  /* गणना हेतु पात्रता: वर्तमान नियम या पहले से दर्ज उपस्थिति */
  function eligibleForCounting(child, session, store) {
    if (childEligible(child, session)) return true;
    return hasAttendanceRecord(store, session.sessionId, child);
  }

  /* ---------- उपस्थिति ---------- */
  function findAttendance(store, sessionId, studentId) {
    var found = null;
    (store.attendance || []).forEach(function (a) {
      if (a.sessionId === sessionId && a.studentId === studentId) found = a;
    });
    return found;
  }

  /* नियम: एक बच्चा + सत्र = एक ही रिकॉर्ड (डुप्लिकेट नहीं) */
  function markAttendance(store, rec) {
    /* rec: { sessionId, studentId, status, recordedBy, note } */
    if (!store.attendance) store.attendance = [];
    if (ATTENDANCE_STATUSES.indexOf(rec.status) === -1) return { ok: false, reason: 'अमान्य उपस्थिति स्थिति' };
    var session = null;
    (store.classSessions || []).forEach(function (s) { if (s.sessionId === rec.sessionId) session = s; });
    if (!session) return { ok: false, reason: 'सत्र नहीं मिला' };
    if (session.status === 'CANCELLED') return { ok: false, reason: 'रद्द सत्र के लिए उपस्थिति दर्ज नहीं होती' };
    if (session.status !== 'CONDUCTED') return { ok: false, reason: 'केवल आयोजित (CONDUCTED) सत्र के लिए उपस्थिति दर्ज होती है' };
    var child = null;
    (store.profiles || []).forEach(function (p) {
      if ((p.studentId || p.id) === rec.studentId || p.id === rec.studentId) child = p;
    });
    if (!child) return { ok: false, reason: 'बच्चा नहीं मिला' };
    if (!childEligible(child, session)) {
      return { ok: false, reason: 'नामांकन-तिथि/केंद्र के कारण यह बच्चा इस सत्र के लिए पात्र नहीं' };
    }
    var existing = findAttendance(store, session.sessionId, child.studentId || child.id);
    if (existing) return { ok: false, reason: 'इस सत्र की उपस्थिति पहले से दर्ज है (सुधार उपयोग करें)', record: existing };
    var ar = {
      attendanceId: nextId(store, 'attendance', 'ATT', 'attendanceId'),
      sessionId: session.sessionId,
      studentId: child.studentId || child.id,
      childId: child.id,
      centreId: session.centreId || '',
      teacherId: session.teacherId || '',
      date: session.date,
      status: rec.status,
      recordedAt: Date.now(),
      recordedBy: rec.recordedBy || '',
      note: rec.note || '',
      corrections: []
    };
    store.attendance.push(ar);
    return { ok: true, record: ar };
  }

  /* सुधार: मूल प्रविष्टि सुरक्षित, correction history में दर्ज */
  function correctAttendance(store, attendanceId, newStatus, by, reason) {
    if (ATTENDANCE_STATUSES.indexOf(newStatus) === -1) return { ok: false, reason: 'अमान्य स्थिति' };
    var rec = null;
    (store.attendance || []).forEach(function (a) { if (a.attendanceId === attendanceId) rec = a; });
    if (!rec) return { ok: false, reason: 'रिकॉर्ड नहीं मिला' };
    if (!rec.corrections) rec.corrections = [];
    rec.corrections.push({
      at: Date.now(), by: by || '', from: rec.status, to: newStatus, reason: reason || ''
    });
    rec.status = newStatus;
    rec.correctedAt = Date.now();
    rec.correctedBy = by || '';
    return { ok: true, record: rec };
  }

  /* ---------- उपस्थिति प्रतिशत ----------
     सूत्र: (उपस्थित पात्र आयोजित सत्र ÷ पात्र आयोजित सत्र) × 100
     हटाएँ: रद्द सत्र · नामांकन-पूर्व · EXCUSED (भाजक से) */
  function attendanceSummary(child, store, filter) {
    filter = filter || {};
    var sessions = (store.classSessions || []).filter(function (s) {
      if (s.status !== 'CONDUCTED') return false;
      if (!eligibleForCounting(child, s, store)) return false;
      if (filter.from && s.date < filter.from) return false;
      if (filter.to && s.date > filter.to) return false;
      if (filter.moduleId && s.moduleId !== filter.moduleId) return false;
      return true;
    });
    var present = 0, absent = 0, excused = 0, unmarked = 0;
    sessions.forEach(function (s) {
      var a = findAttendance(store, s.sessionId, child.studentId || child.id);
      if (!a) { unmarked++; return; }
      if (a.status === 'PRESENT') present++;
      else if (a.status === 'ABSENT') absent++;
      else if (a.status === 'EXCUSED') excused++;
    });
    /* सूत्र: उपस्थित पात्र आयोजित सत्र ÷ पात्र आयोजित सत्र
       भाजक = सभी पात्र आयोजित सत्र − EXCUSED (नियमानुसार)
       अनिर्दिष्ट (रजिस्टर अधूरा) सत्र भाजक में रहते हैं — उपस्थिति अनुमानित नहीं होती,
       पर प्रतिशत यथार्थ रहे इसलिए अनिर्दिष्ट सत्र उपस्थित नहीं माने जाते */
    var denominator = sessions.length - excused;
    var numerator = present;
    var pct = denominator > 0 ? Math.round((numerator / denominator) * 1000) / 10 : null;
    return {
      present: present, absent: absent, excused: excused, unmarked: unmarked,
      eligibleConducted: sessions.length,
      denominator: denominator,
      numerator: numerator,
      percentage: pct /* null = N/A */
    };
  }

  function formatPercent(s) {
    return s.percentage === null ? 'N/A' : (s.percentage + '% (' + s.numerator + '/' + s.denominator + ')');
  }

  /* ---------- FOLLOW-UP (सहायक स्मरण) ---------- */
  /* केवल वास्तविक ABSENT रिकॉर्ड; रद्द/EXCUSED/नामांकन-पूर्व नहीं */
  function followUpFor(child, store, filter) {
    var absents = (store.attendance || []).filter(function (a) {
      if ((a.studentId || a.childId) !== (child.studentId || child.id)) return false;
      if (a.status !== 'ABSENT') return false;
      var session = null;
      (store.classSessions || []).forEach(function (s) { if (s.sessionId === a.sessionId) session = s; });
      if (!session || session.status !== 'CONDUCTED') return false;
      if (!eligibleForCounting(child, session, store)) return false;
      if (filter && filter.from && session.date < filter.from) return false;
      if (filter && filter.to && session.date > filter.to) return false;
      return true;
    });
    absents.sort(function (x, y) { return x.date < y.date ? -1 : 1; });
    return {
      count: absents.length,
      required: absents.length >= 2,
      dates: absents.map(function (a) { return a.date; })
    };
  }

  /* ---------- साप्ताहिक/मासिक सारांश ---------- */
  function periodReport(store, opts) {
    /* opts: { from, to, centreId, teacherId, className, moduleId, studentId } */
    var sessions = (store.classSessions || []).filter(function (s) {
      if (opts.from && s.date < opts.from) return false;
      if (opts.to && s.date > opts.to) return false;
      if (opts.centreId && s.centreId !== opts.centreId) return false;
      if (opts.teacherId && s.teacherId !== opts.teacherId) return false;
      if (opts.className && s.className !== opts.className) return false;
      if (opts.moduleId && s.moduleId !== opts.moduleId) return false;
      return true;
    });
    var scheduled = sessions.length;
    var conducted = sessions.filter(function (s) { return s.status === 'CONDUCTED'; }).length;
    var cancelled = sessions.filter(function (s) { return s.status === 'CANCELLED'; }).length;
    var p = 0, a = 0, e = 0;
    (store.attendance || []).forEach(function (rec) {
      if (opts.studentId && (rec.studentId || rec.childId) !== opts.studentId) return;
      var inSess = sessions.some(function (s) { return s.sessionId === rec.sessionId; });
      if (!inSess) return;
      if (rec.status === 'PRESENT') p++;
      else if (rec.status === 'ABSENT') a++;
      else if (rec.status === 'EXCUSED') e++;
    });
    var denom = p + a;
    return {
      from: opts.from, to: opts.to,
      scheduled: scheduled, conducted: conducted, cancelled: cancelled,
      present: p, absent: a, excused: e,
      percentage: denom ? Math.round((p / denom) * 1000) / 10 : null,
      numerator: p, denominator: denom,
      sessions: sessions
    };
  }

  function weekRange(dateStr) {
    var mon = mondayOf(dateStr);
    var d = new Date(mon + 'T00:00:00');
    d.setDate(d.getDate() + 6);
    return { from: mon, to: ymd(d) };
  }

  function monthRange(yyyyMM) {
    return { from: yyyyMM + '-01', to: yyyyMM + '-' + ('0' + new Date(Number(yyyyMM.slice(0, 4)), Number(yyyyMM.slice(5, 7)), 0).getDate()).slice(-2) };
  }

  /* शिक्षक उत्तरदायित्व सारांश */
  function teacherSummary(store, teacherId, opts) {
    opts = opts || {};
    var sessions = (store.classSessions || []).filter(function (s) {
      if (s.teacherId !== teacherId) return false;
      if (opts.from && s.date < opts.from) return false;
      if (opts.to && s.date > opts.to) return false;
      return true;
    });
    var conducted = sessions.filter(function (s) { return s.status === 'CONDUCTED'; });
    var registersDone = 0, registersPending = 0, p = 0, a = 0, e = 0;
    conducted.forEach(function (s) {
      var recs = (store.attendance || []).filter(function (r) { return r.sessionId === s.sessionId; });
      var elig = eligibleChildren(store, s).length;
      if (recs.length >= elig && elig > 0) registersDone++; else registersPending++;
      recs.forEach(function (r) {
        if (r.status === 'PRESENT') p++;
        else if (r.status === 'ABSENT') a++;
        else if (r.status === 'EXCUSED') e++;
      });
    });
    return {
      scheduled: sessions.length,
      conducted: conducted.length,
      cancelled: sessions.filter(function (s) { return s.status === 'CANCELLED'; }).length,
      registersDone: registersDone,
      registersPending: registersPending,
      present: p, absent: a, excused: e
    };
  }

  global.Attendance = {
    SESSION_STATUSES: SESSION_STATUSES,
    ATTENDANCE_STATUSES: ATTENDANCE_STATUSES,
    ATT_HI: ATT_HI,
    createSession: createSession,
    updateSession: updateSession,
    childEligible: childEligible,
    eligibleChildren: eligibleChildren,
    eligibleForCounting: eligibleForCounting,
    hasAttendanceRecord: hasAttendanceRecord,
    findAttendance: findAttendance,
    markAttendance: markAttendance,
    correctAttendance: correctAttendance,
    attendanceSummary: attendanceSummary,
    formatPercent: formatPercent,
    followUpFor: followUpFor,
    periodReport: periodReport,
    weekRange: weekRange,
    monthRange: monthRange,
    mondayOf: mondayOf,
    ymd: ymd,
    teacherSummary: teacherSummary
  };
})(window);
