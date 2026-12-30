/* ============================================================
   Ujjawal बालमित्र - व्यवस्थापक पैनल (Admin Panel)
   लॉगिन, बच्चों के रिकॉर्ड, प्रगति, निर्यात, बैकअप और पुनर्स्थापना
   ============================================================ */
(function (global) {
  'use strict';

  var C = global.UjContent;

  function esc(s) { return global.App.esc(s); }
  function IC(n) { return C.icon(n); }
  function el(id) { return document.getElementById(id); }
  function view() { return global.App.view(); }

  function authed() {
    return global.App.state.adminLoggedIn === true;
  }

  function activeProfiles() {
    return global.App.data.profiles.filter(function (p) { return p.active !== false; });
  }

  function moduleProgress(p, mod) {
    if (!p.progress || !p.progress[mod.id]) return { done: 0, total: mod.steps.length, pct: 0, completed: false };
    var pr = p.progress[mod.id];
    var done = 0;
    for (var i = 0; i < mod.steps.length; i++) if (pr.steps[i]) done++;
    return {
      done: done,
      total: mod.steps.length,
      pct: Math.round((done / mod.steps.length) * 100),
      completed: !!pr.completed
    };
  }

  function isCompleteProfile(p) {
    return !!(p.name && p.dream);
  }

  /* ============ पहचान स्वीकृति (Identity Approval Workflow) ============
     महत्वपूर्ण: शिक्षक केवल भौतिक जाँच की पुष्टि दर्ज करता है (दस्तावेज़ का
     कोई नंबर/चित्र यहाँ कभी नहीं आता)। अंतिम स्वीकृति केवल केंद्र व्यवस्थापक देता है। */
  function identityChip(p, size) {
    var s = global.App.identityStatus(p);
    var icon = s.tick ? '<span class="tick-ok tiny-tick">' + IC('check') + '</span>' : '';
    if (s.key === 'approved') {
      return '<span class="chip id-approved">' + icon + 'Approved</span>';
    }
    if (s.key === 'not_approved') {
      return '<span class="chip off">Not Approved</span>';
    }
    return '<span class="chip id-pending">' + s.label + '</span>';
  }

  function ensureIdentity(p) {
    if (!p.identity) p.identity = { status: 'pending', stage: 'none', history: [] };
    if (!p.identity.history) p.identity.history = [];
    return p.identity;
  }

  function pushIdentityHistory(p, action, reason, role, by) {
    var A = global.App;
    var idn = ensureIdentity(p);
    var r = role;
    if (!r) {
      r = A.state.masterLoggedIn ? 'Master Administrator'
        : (A.state.adminLoggedIn ? 'Centre Administrator'
        : (A.state.teacherId ? 'Teacher' : 'Centre Administrator'));
    }
    var who = by;
    if (!who) {
      if (r === 'Teacher') who = A.state.teacherName || 'शिक्षक';
      else if (r === 'Master Administrator') who = A.masterName();
      else who = A.state.adminName || 'केंद्र व्यवस्थापक';
    }
    idn.history.push({
      at: Date.now(),
      by: who,
      role: r,
      action: action,
      reason: reason || ''
    });
    p.updatedAt = Date.now();
  }

  /* शिक्षक: भौतिक दस्तावेज़ जाँच की पुष्टि भेजता है (कोई दस्तावेज़ डेटा नहीं) */
  function submitVerification(p, note) {
    var idn = ensureIdentity(p);
    idn.stage = 'verified';
    idn.verificationStatus = 'verified';
    idn.verifiedById = global.App.state.teacherId || '';
    idn.verifiedByName = global.App.state.teacherName || '';
    idn.verifiedBy = idn.verifiedById;
    idn.verifiedAt = Date.now();
    idn.verificationNote = note || 'पहचान दस्तावेज़ भौतिक रूप से जाँचा गया';
    pushIdentityHistory(p, 'verification_submitted', idn.verificationNote, 'Teacher');
    return global.App.saveProfiles();
  }

  /* केंद्र व्यवस्थापक: स्वीकृत / अस्वीकृत — पर अपना ही सत्यापन स्वयं स्वीकृत नहीं कर सकते */
  function decideIdentity(p, decision, reason, roleLabel) {
    var A = global.App;
    var idn = ensureIdentity(p);
    var approverName = A.state.adminName || 'केंद्र व्यवस्थापक';
    var approverId = A.state.adminId || 'primary';
    /* अलगाव-नियम: जिसने सत्यापन भेजा, वही व्यक्ति उसे स्वीकृत नहीं कर सकता */
    if (idn.verifiedByName && approverName && idn.verifiedByName === approverName) {
      return Promise.reject(new Error('SELF_APPROVAL'));
    }
    if (idn.verifiedById && approverId && idn.verifiedById === approverId) {
      return Promise.reject(new Error('SELF_APPROVAL'));
    }
    idn.status = decision;
    idn.decision = decision;
    idn.reviewedById = approverId;
    idn.reviewedBy = approverName;
    idn.reviewedAt = Date.now();
    idn.reason = reason || '';
    pushIdentityHistory(p, decision === 'approved' ? 'approved' : 'not_approved', reason, roleLabel || 'Centre Administrator');
    global.Skills.pushAudit(global.App.data, {
      action: 'identity_' + decision, studentId: p.studentId || p.id,
      actorId: approverId, actorRole: roleLabel || 'Centre Administrator',
      prevStatus: idn.status, newStatus: decision, reason: reason || ''
    });
    global.App.saveAuditLog();
    return global.App.saveProfiles();
  }

  /* केंद्र व्यवस्थापक: पुनः सत्यापन के लिए लौटाएँ (Return for Re-verification) */
  function returnForReverification(p, remark) {
    var A = global.App;
    var idn = ensureIdentity(p);
    idn.status = 'pending';
    idn.stage = 'none';
    idn.decision = 'reverification';
    idn.reviewedById = A.state.adminId || 'primary';
    idn.reviewedBy = A.state.adminName || 'केंद्र व्यवस्थापक';
    idn.reviewedAt = Date.now();
    idn.reason = remark || '';
    pushIdentityHistory(p, 'returned_for_reverification', remark, 'Centre Administrator');
    return A.saveProfiles();
  }

  /* मास्टर व्यवस्थापक: निर्णय बदल सकती हैं / रद्द (REVOKED) कर सकती हैं (कारण सहित) */
  function overrideIdentity(p, decision, reason) {
    var idn = ensureIdentity(p);
    idn.status = decision;
    idn.decision = decision;
    idn.reviewedBy = global.App.masterName();
    idn.reviewedAt = Date.now();
    idn.reason = reason || '';
    pushIdentityHistory(p, 'master_override_' + decision, reason, 'Master Administrator', global.App.masterName());
    global.Skills.pushAudit(global.App.data, {
      action: 'identity_override_' + decision, studentId: p.studentId || p.id,
      actorId: global.App.masterName(), actorRole: 'Master Administrator',
      prevStatus: idn.status, newStatus: decision, reason: reason || ''
    });
    global.App.saveAuditLog();
    return global.App.saveProfiles();
  }

  /* ---------------- CSV ---------------- */
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function exportCsv() {
    var A = global.App;
    var rows = [];
    rows.push(['नाम', 'कक्षा', 'स्कूल', 'जन्मतिथि', 'उम्र', 'सपना', 'सक्रिय', 'बनाई गई',
      'अभिभावक', 'संबंध', 'सहमति तिथि', 'नियम संस्करण', 'फ़ोटो सहमति',
      'माइलस्टोन', 'कंप्यूटर %', 'मोबाइल %', 'सुरक्षा %', 'पूरी गतिविधियाँ'].map(csvCell).join(','));
    global.App.data.profiles.forEach(function (p) {
      var activities = 0;
      C.modules.forEach(function (mod) {
        var pr = p.progress && p.progress[mod.id];
        if (pr) activities += Object.keys(pr.activities || {}).length;
      });
      var cons = A.consentOf(p);
      var age = A.calcAge(p.dob);
      rows.push([
        p.name,
        A.classLabel(p.className) || '-',
        p.school || '-',
        p.dob || '-',
        age ? A.formatAge(age) : '-',
        (A.dreamOf(p.dream) || {}).label || '-',
        p.active !== false ? 'हाँ' : 'नहीं',
        A.formatDate(p.createdAt),
        cons.parentName || '-',
        cons.relationship || '-',
        cons.acceptedAt ? A.formatDate(cons.acceptedAt) : '-',
        cons.termsVersion || '-',
        cons.photoConsent === true ? 'हाँ' : (cons.photoConsent === false ? 'नहीं/वापस ली' : 'दर्ज नहीं'),
        Object.keys(p.milestones || {}).length,
        moduleProgress(p, C.modules[0]).pct,
        moduleProgress(p, C.modules[1]).pct,
        moduleProgress(p, C.modules[2]).pct,
        activities
      ].map(csvCell).join(','));
    });
    var csv = '\ufeff' + rows.join('\r\n');
    global.App.download('ujjawal-balmitra-records-' + Date.now() + '.csv', csv, 'text/csv;charset=utf-8');
    global.App.toast('CSV फ़ाइल डाउनलोड हो गई।');
  }

  /* ---------------- बैकअप / पुनर्स्थापना ---------------- */
  function backup() {
    Store.exportAll().then(function (all) {
      var payload = {
        app: 'Ujjawal Balmitra',
        version: 1,
        exportedAt: new Date().toISOString(),
        note: 'यह फ़ाइल केवल इसी ऐप में पुनर्स्थापित की जा सकती है।',
        data: all
      };
      global.App.download('ujjawal-balmitra-backup-' + Date.now() + '.json', JSON.stringify(payload, null, 2));
      global.App.toast('बैकअप फ़ाइल बन गई। इसे सुरक्षित जगह रखें।');
    });
  }

  function restore(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var parsed = JSON.parse(reader.result);
        var payload = parsed && parsed.data ? parsed.data : parsed;
        if (!payload || typeof payload !== 'object') throw new Error('bad file');
        Store.importAll(payload).then(function () {
          return global.App.loadAll();
        }).then(function () {
          global.App.toast('डेटा पुनर्स्थापित हो गया।');
          global.App.go('#/admin/dashboard');
        });
      } catch (e) {
        global.App.toast('फ़ाइल ठीक नहीं है। सही बैकअप फ़ाइल चुनें।', 'err');
      }
    };
    reader.readAsText(file);
  }

  /* ---------------- रेंडर ---------------- */
  function render(name, arg) {
    if (name === 'logout') {
      global.App.state.adminLoggedIn = false;
      /* v1.13 सुधार: शिक्षक सत्र भी साफ़ करें — अन्यथा शिक्षक लॉगिन के बाद
         व्यवस्थापक/मास्टर को प्रमाणपत्र दृश्य "Access Denied" दिखाता था
         और भूमिका-लेबल गलत दर्ज हो सकते थे */
      global.App.state.teacherId = null;
      global.App.state.teacherName = null;
      global.App.toast('आप लॉगआउट हो गए।');
      global.App.go('#/admin/login');
      return;
    }
    if (!authed() && name !== 'login' && name !== 'teacher-view') {
      global.App.go('#/admin/login');
      return;
    }
    switch (name) {
      case 'login': return renderLogin();
      case 'dashboard': return renderDashboard();
      case 'master': return renderMaster();
      case 'labs': return renderLabs();
      case 'lab': return renderLabReport(arg);
      case 'teachers': return renderTeachers();
      case 'teacher-view': return renderTeacherPanel();
      case 'progress': return renderProgressOverview();
      case 'attendance': return renderAttendanceReports();
      case 'children': return renderChildren();
      case 'child': return renderChild(arg);
      case 'settings': return renderSettings();
      default: return renderDashboard();
    }
  }

  function adminShell(title, bodyHtml) {
    view().innerHTML =
      '<div class="admin-head">' +
        '<div class="admin-title"><div class="admin-badge">' + IC('lock') + '</div>' +
        '<div><h2>व्यवस्थापक पैनल</h2><p class="muted small">' + esc(title) + '</p></div></div>' +
        '<div class="admin-actions">' +
          '<button class="btn btn-ghost" data-go="#/home">' + IC('home') + ' ऐप</button>' +
          '<button class="btn btn-ghost" data-go="#/admin/logout">लॉगआउट</button>' +
        '</div>' +
      '</div>' +
      '<div class="admin-tabs">' +
        '<button class="tab" data-go="#/admin/dashboard">डैशबोर्ड</button>' +
        '<button class="tab master" data-go="#/admin/master">मास्टर डैशबोर्ड — सभी गतिविधियाँ</button>' +
        '<button class="tab labs" data-go="#/admin/labs">लैब डेटा — अपलोड और रिपोर्ट</button>' +
        '<button class="tab" data-go="#/admin/teachers">शिक्षक प्रोफ़ाइल</button>' +
        '<button class="tab" data-go="#/admin/progress">प्रगति अवलोकन</button>' +
        '<button class="tab" data-go="#/admin/attendance">उपस्थिति और रिपोर्ट</button>' +
        '<button class="tab" data-go="#/admin/children">बच्चों के रिकॉर्ड</button>' +
        '<button class="tab" data-go="#/admin/settings">सेटिंग्स और बैकअप</button>' +
      '</div>' +
      '<div class="admin-body">' + bodyHtml + '</div>';
    global.App.bindGo();
  }

  function renderLogin() {
    view().innerHTML =
      '<div class="card login-card">' +
        '<div class="admin-badge big">' + IC('lock') + '</div>' +
        '<h2>लॉगिन</h2>' +
        '<p class="muted">यह क्षेत्र केवल शिक्षक / व्यवस्थापक के लिए है।</p>' +
        '<div class="admin-tabs" style="justify-content:center">' +
          '<button class="tab" id="roleAdmin">व्यवस्थापक (Admin)</button>' +
          '<button class="tab" id="roleTeacher">शिक्षक (Teacher)</button>' +
        '</div>' +
        '<div id="loginForm"></div>' +
        '<p class="note">पासवर्ड भूल गए? व्यवस्थापक पासवर्ड रीसेट करना होगा — दस्तावेज़ में दिए चरण देखें।</p>' +
      '</div>';

    var mode = 'admin';
    function paintForm() {
      el('loginForm').innerHTML = mode === 'admin'
        ? '<label class="field-label">व्यवस्थापक का नाम / उपयोगकर्ता नाम (वैकल्पिक)</label>' +
          '<input class="field" id="adUser" placeholder="जैसे: Dr Deepa Shukla">' +
          '<label class="field-label">पासवर्ड</label>' +
          '<input class="field" type="password" id="adPw" placeholder="व्यवस्थापक पासवर्ड">' +
          '<button class="btn btn-primary big" id="adLogin">लॉगिन करें</button>'
        : '<label class="field-label">शिक्षक उपयोगकर्ता नाम (Username)</label>' +
          '<input class="field" id="tcUser" placeholder="जैसे: rsharma">' +
          '<label class="field-label">पासवर्ड</label>' +
          '<input class="field" type="password" id="tcPw" placeholder="शिक्षक पासवर्ड">' +
          '<button class="btn btn-primary big" id="tcLogin">लॉगिन करें</button>' +
          '<p class="note">शिक्षक खाते मास्टर व्यवस्थापक (Dr Deepa Shukla) बनाती हैं।</p>';
      bindLogin();
    }
    function bindLogin() {
      if (mode === 'admin') {
        var doAdmin = function () {
          var r = global.App.verifyAdminCredentials(el('adUser').value, el('adPw').value);
          if (r.ok) {
            global.App.state.adminLoggedIn = true;
            global.App.state.adminName = r.name;
            global.App.state.adminId = r.account;
            /* v1.13 सुधार: व्यवस्थापक लॉगिन पर शिक्षक सत्र साफ़ — भूमिका-मिश्रण नहीं */
            global.App.state.teacherId = null;
            global.App.state.teacherName = null;
            global.App.toast('स्वागत है, ' + r.name + '!');
            global.App.go('#/admin/dashboard');
          } else {
            global.App.toast('पासवर्ड गलत है।', 'err');
          }
        };
        el('adLogin').onclick = doAdmin;
        el('adPw').onkeydown = function (e) { if (e.key === 'Enter') doAdmin(); };
        el('adPw').focus();
      } else {
        var doTeach = function () {
          var r = global.App.verifyTeacherCredentials(el('tcUser').value, el('tcPw').value);
          if (r.ok) {
            global.App.state.teacherId = r.teacher.id;
            global.App.state.teacherName = r.teacher.name;
            global.App.state.adminLoggedIn = false;
            global.App.toast('स्वागत है, ' + r.teacher.name + ' जी!');
            global.App.go('#/teacher');
          } else {
            global.App.toast('उपयोगकर्ता नाम या पासवर्ड गलत है।', 'err');
          }
        };
        el('tcLogin').onclick = doTeach;
        el('tcPw').onkeydown = function (e) { if (e.key === 'Enter') doTeach(); };
        el('tcUser').focus();
      }
    }
    el('roleAdmin').onclick = function () {
      mode = 'admin';
      el('roleAdmin').classList.add('master');
      el('roleTeacher').classList.remove('master');
      paintForm();
    };
    el('roleTeacher').onclick = function () {
      mode = 'teacher';
      el('roleTeacher').classList.add('master');
      el('roleAdmin').classList.remove('master');
      paintForm();
    };
    el('roleAdmin').classList.add('master');
    paintForm();
  }

  /* ================= शिक्षक पैनल ================= */
  function renderTeacherPanel() {
    var A = global.App;
    var t = null;
    (A.data.teachers || []).forEach(function (x) { if (x.id === A.state.teacherId) t = x; });
    if (!t) { A.go('#/admin/login'); return; }

    var mine = A.data.profiles.filter(function (p) {
      return p.teacherId === t.id || (!p.teacherId && t.classes && t.classes.indexOf(String(p.className)) > -1);
    });
    if (!mine.length) mine = A.data.profiles.filter(function (p) { return p.teacherId === t.id; });

    var acts = allActivities();
    var childRows = mine.map(function (p) {
      var done = 0;
      acts.forEach(function (a) {
        var pr = p.progress && p.progress[a.moduleId];
        if (pr && pr.activities && pr.activities[a.id]) done++;
      });
      var age = A.calcAge(p.dob);
      var sessions = (A.data.sessions || []).filter(function (s) { return s.childId === p.id; });
      return '<tr>' +
        '<td>' + A.avatarHtml(p, 'tiny') + '</td>' +
        '<td><strong>' + esc(p.name) + '</strong><br><span class="small muted">' + esc(A.classLabel(p.className) || '—') + '</span></td>' +
        '<td>' + esc(age ? A.formatAge(age) : '—') + '</td>' +
        '<td>' + done + ' / ' + acts.length + '</td>' +
        '<td>' + Object.keys(p.milestones || {}).length + '</td>' +
        '<td>' + sessions.length + '</td>' +
        '<td>' + identityChip(p) + '</td>' +
        '<td class="row-actions tight action-col">' +
          '<button class="btn btn-outline small-btn" data-session="' + esc(p.id) + '">सत्र दर्ज</button>' +
          '<button class="btn btn-green small-btn" data-progress="' + esc(p.id) + '">प्रगति</button>' +
          '<button class="btn btn-primary small-btn" data-skills="' + esc(p.id) + '">कौशल</button>' +
          (A.identityStatus(p).key === 'pending_verification'
            ? '<button class="btn btn-green small-btn" data-verify="' + esc(p.id) + '">पहचान सत्यापन</button>'
            : '') +
        '</td>' +
      '</tr>';
    }).join('');

    var classCounts = {};
    mine.forEach(function (p) {
      var k = p.className ? 'कक्षा ' + p.className : 'कक्षा दर्ज नहीं';
      classCounts[k] = (classCounts[k] || 0) + 1;
    });
    var classHtml = Object.keys(classCounts).map(function (k) {
      return '<div class="class-chip"><strong>' + esc(k) + '</strong><span>' + classCounts[k] + ' बच्चे</span></div>';
    }).join('') || '<p class="muted small">कोई बच्चा असाइन नहीं।</p>';

    var sessionRows = (A.data.sessions || []).filter(function (s) { return s.teacherId === t.id; })
      .sort(function (a, b) { return b.date - a.date; }).slice(0, 20).map(function (s) {
        var c = A.getProfile(s.childId);
        return '<tr><td>' + esc(A.formatDate(s.date)) + '</td><td><strong>' + esc(c ? c.name : '—') + '</strong></td>' +
          '<td>' + esc(s.note || '—') + '</td></tr>';
      }).join('');

    /* शिक्षक: सत्र प्रबंधन + उपस्थिति रजिस्टर */
    var Aatt = global.Attendance;
    var storeAtt = { classSessions: A.data.classSessions, attendance: A.data.attendance, profiles: A.data.profiles, teachers: A.data.teachers };
    var mySessions = (A.data.classSessions || []).filter(function (s) { return s.teacherId === t.id; })
      .sort(function (x, y) { return x.date < y.date ? 1 : -1; });
    var sessionRows = mySessions.map(function (s) {
      var recs = (A.data.attendance || []).filter(function (r) { return r.sessionId === s.sessionId; });
      var elig = Aatt.eligibleChildren(storeAtt, s).length;
      var mod = C.moduleById(s.moduleId);
      return '<tr>' +
        '<td><strong>' + esc(s.sessionId) + '</strong></td>' +
        '<td>' + esc(s.date) + '</td>' +
        '<td>' + esc(mod ? mod.title : (s.moduleId || '—')) + '</td>' +
        '<td>' + esc(s.topic || '—') + '</td>' +
        '<td>' + esc(s.className || '—') + '</td>' +
        '<td><span class="chip ' + (s.status === 'CONDUCTED' ? 'on' : (s.status === 'CANCELLED' ? 'off' : 'id-pending')) + '">' + esc(s.status) + '</span></td>' +
        '<td>' + recs.length + '/' + elig + '</td>' +
        '<td class="row-actions tight action-col">' +
          '<button class="btn btn-primary small-btn" data-register="' + esc(s.sessionId) + '">रजिस्टर</button>' +
          (s.status === 'SCHEDULED' ? '<button class="btn btn-green small-btn" data-conduct="' + esc(s.sessionId) + '">आयोजित</button>' : '') +
          (s.status === 'SCHEDULED' ? '<button class="btn btn-ghost small-btn" data-cancel="' + esc(s.sessionId) + '">रद्द</button>' : '') +
        '</td>' +
      '</tr>';
    }).join('');

    var tSummary = Aatt.teacherSummary({ classSessions: A.data.classSessions, attendance: A.data.attendance }, t.id, {});

    var followRows = (A.data.profiles || []).filter(function (p) { return !p.teacherId || p.teacherId === t.id; }).map(function (p) {
      var fu = Aatt.followUpFor(p, storeAtt, {});
      return fu.required ? '<li><span class="tick">' + IC('warning') + '</span><div><strong>' + esc(p.name) + '</strong> — ' +
        fu.count + ' बार अनुपस्थित (' + esc(fu.dates.join(', ')) + ')' +
        ' <button class="btn btn-outline small-btn" data-followup="' + esc(p.id) + '">सहायक नोट दर्ज</button></div></li>' : '';
    }).join('');

    view().innerHTML =
      '<div class="admin-head">' +
        '<div class="admin-title"><div class="admin-badge">' + IC('people') + '</div>' +
        '<div><h2>शिक्षक पैनल</h2><p class="muted small">' + esc(t.name) + ' · ' + esc(t.subjects || t.qualification || 'शिक्षक') + '</p></div></div>' +
        '<div class="admin-actions">' +
          '<button class="btn btn-ghost" data-go="#/home">' + IC('home') + ' ऐप</button>' +
          '<button class="btn btn-ghost" id="tcLogout">लॉगआउट</button>' +
        '</div>' +
      '</div>' +

      '<div class="stat-grid">' +
        '<div class="stat-card"><div class="stat-icon">' + IC('people') + '</div>' +
          '<div class="stat-num">' + mine.length + '</div><div class="stat-label">मेरे बच्चे (Assigned)</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('hand') + '</div>' +
          '<div class="stat-num">' + tSummary.scheduled + '</div><div class="stat-label">सत्र निर्धारित</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('check') + '</div>' +
          '<div class="stat-num">' + tSummary.conducted + '</div><div class="stat-label">सत्र आयोजित</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('clock') + '</div>' +
          '<div class="stat-num">' + tSummary.registersPending + '</div><div class="stat-label">रजिस्टर बाकी</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('medal') + '</div>' +
          '<div class="stat-num">' + tSummary.present + '/' + tSummary.absent + '/' + tSummary.excused + '</div>' +
          '<div class="stat-label">उपस्थित/अनुपस्थित/स्वीकृत</div></div>' +
      '</div>' +

      '<h3 class="section-title">सत्र (Sessions) — सप्ताह में एक से अधिक सत्र</h3>' +
      '<div class="card">' +
        '<button class="btn btn-primary" id="sessNew">' + IC('hand') + ' नया सत्र बनाएँ</button>' +
        '<div class="table-card" style="margin-top:12px">' +
          (sessionRows
            ? '<table class="records"><thead><tr><th>सत्र ID</th><th>तिथि</th><th>मॉड्यूल</th><th>विषय</th><th>समूह</th><th>स्थिति</th><th>उपस्थिति</th><th class="action-col">कार्य</th></tr></thead><tbody>' + sessionRows + '</tbody></table>'
            : '<p class="muted">अभी कोई सत्र नहीं। "नया सत्र बनाएँ" दबाएँ।</p>') +
        '</div>' +
      '</div>' +

      (followRows ? '<h3 class="section-title">FOLLOW-UP REQUIRED · विशेष ध्यान आवश्यक (सहायक स्मरण)</h3>' +
        '<div class="card"><ul class="point-list">' + followRows + '</ul>' +
        '<p class="small muted">यह केवल सहायक स्मरण है — कोई दंड/प्रतिबंध नहीं।</p></div>' : '') +

      '<h3 class="section-title">मेरे बच्चे और प्रगति</h3>' +
      '<div class="card table-card">' +
        (mine.length
          ? '<table class="records"><thead><tr><th></th><th>नाम</th><th>उम्र</th><th>गतिविधियाँ</th><th>माइलस्टोन</th><th>सत्र</th><th>पहचान स्थिति</th><th class="action-col">कार्य</th></tr></thead><tbody>' + childRows + '</tbody></table>'
          : '<p class="muted">अभी आपको कोई बच्चा असाइन नहीं है। मास्टर व्यवस्थापक बच्चे असाइन करेंगी।</p>') +
      '</div>' +

      '<h3 class="section-title">कक्षा-वार जानकारी</h3>' +
      '<div class="card"><div class="class-grid">' + classHtml + '</div></div>' +

      '<h3 class="section-title">हाल के सीखने के सत्र (Learning Sessions)</h3>' +
      '<div class="card table-card">' +
        (sessionRows
          ? '<table class="records"><thead><tr><th>दिनांक</th><th>बच्चा</th><th>टिप्पणी</th></tr></thead><tbody>' + sessionRows + '</tbody></table>'
          : '<p class="muted">अभी कोई सत्र दर्ज नहीं।</p>') +
      '</div>';

    el('tcLogout').onclick = function () {
      A.state.teacherId = null;
      A.state.teacherName = null;
      A.toast('आप लॉगआउट हो गए।');
      A.go('#/admin/login');
    };
    global.App.bindGo();
    Array.prototype.forEach.call(document.querySelectorAll('[data-session]'), function (n) {
      n.onclick = function () {
        var childId = n.getAttribute('data-session');
        var child = A.getProfile(childId);
        A.openModal(
          '<h3>सीखने का सत्र दर्ज करें</h3>' +
          '<p class="muted">बच्चा: <strong>' + esc(child ? child.name : '') + '</strong></p>' +
          '<label class="field-label">सत्र की टिप्पणी</label>' +
          '<input class="field" id="sesNote" placeholder="जैसे: माउस अभ्यास पूरा कराया">' +
          '<div class="modal-actions">' +
            '<button class="btn btn-ghost" id="sesCancel">रद्द करें</button>' +
            '<button class="btn btn-primary" id="sesSave">सहेजें</button>' +
          '</div>');
        el('sesCancel').onclick = A.closeModal;
        el('sesSave').onclick = function () {
          A.data.sessions = A.data.sessions || [];
          A.data.sessions.push({
            id: 's' + Date.now().toString(36),
            childId: childId,
            teacherId: t.id,
            date: Date.now(),
            note: el('sesNote').value.trim()
          });
          A.saveSessions().then(function () {
            A.closeModal();
            A.toast('सत्र दर्ज हो गया।');
            renderTeacherPanel();
          });
        };
      };
    });

    /* शिक्षक: सीखने की प्रोफ़ाइल (मॉड्यूल-वार प्रगति + कौशल स्थिति, केवल पठन) */
    Array.prototype.forEach.call(document.querySelectorAll('[data-progress]'), function (n) {
      n.onclick = function () {
        var child = A.getProfile(n.getAttribute('data-progress'));
        if (!child) return;
        A.openModal(
          '<h3>सीखने की प्रोफ़ाइल — ' + esc(child.name) + '</h3>' +
          '<div class="dash-wrap">' + A.learningDashboardHtml(child, { role: 'teacher', showCert: false }) + '</div>' +
          '<p class="note small">शिक्षक केवल देख/सत्यापित कर सकते हैं — छात्र ID या प्रमाणपत्र रिकॉर्ड नहीं बदल सकते।</p>' +
          '<div class="modal-actions"><button class="btn btn-primary" id="dpClose">बंद करें</button></div>');
        el('dpClose').onclick = A.closeModal;
      };
    });

    /* शिक्षक: कौशल स्थिति दर्ज/सत्यापित (केवल असाइन किए बच्चे, केवल पूर्ण कौशल सत्यापित) */
    Array.prototype.forEach.call(document.querySelectorAll('[data-skills]'), function (n) {
      n.onclick = function () {
        var child = A.getProfile(n.getAttribute('data-skills'));
        if (!child) return;
        skillPanelModal(child, t, function () { renderTeacherPanel(); });
      };
    });

    /* ===== Phase 3: सत्र + उपस्थिति ===== */
    el('sessNew').onclick = function () {
      var centre = t.centreId || (A.data.settings && A.data.settings.labName) || '';
      A.openModal(
        '<h3>नया सत्र बनाएँ (Session)</h3>' +
        '<label class="field-label">सत्र तिथि <span class="req">*</span></label>' +
        '<input class="field" type="date" id="ssDate" value="' + global.Attendance.ymd(new Date()) + '">' +
        '<label class="field-label">शुरू / समाप्त समय (वैकल्पिक)</label>' +
        '<div class="toolbar"><input class="field" id="ssStart" type="time" style="max-width:150px"><input class="field" id="ssEnd" type="time" style="max-width:150px"></div>' +
        '<label class="field-label">मॉड्यूल</label>' +
        '<select class="field" id="ssModule">' + C.modules.map(function (m) {
          return '<option value="' + m.id + '">' + esc(m.title) + '</option>';
        }).join('') + '</select>' +
        '<label class="field-label">विषय / कार्य</label>' +
        '<input class="field" id="ssTopic" placeholder="जैसे: माउस अभ्यास">' +
        '<label class="field-label">कक्षा / शिक्षार्थी समूह</label>' +
        '<select class="field" id="ssClass"><option value="">सभी</option>' +
          A.classList().map(function (c) { return '<option value="' + c + '">' + A.classLabel(c) + '</option>'; }).join('') +
        '</select>' +
        '<div class="modal-actions">' +
          '<button class="btn btn-ghost" id="ssCancel">रद्द करें</button>' +
          '<button class="btn btn-primary" id="ssSave">सत्र बनाएँ</button>' +
        '</div>');
      el('ssCancel').onclick = A.closeModal;
      el('ssSave').onclick = function () {
        var r = global.Attendance.createSession(A.data, {
          centreId: centre,
          date: el('ssDate').value,
          startTime: el('ssStart').value,
          endTime: el('ssEnd').value,
          teacherId: t.id,
          className: el('ssClass').value,
          moduleId: el('ssModule').value,
          topic: el('ssTopic').value.trim(),
          status: 'SCHEDULED',
          createdBy: t.name
        });
        if (!r.ok) return A.toast(r.reason, 'err');
        global.Skills.pushAudit(A.data, {
          action: 'session_created', moduleId: el('ssModule').value,
          actorId: t.id, actorRole: 'Teacher', newStatus: 'SCHEDULED',
          reason: 'सत्र ' + r.session.sessionId + ' बनाया'
        });
        A.saveClassSessions().then(function () { return A.saveAuditLog(); }).then(function () {
          A.closeModal();
          A.toast('सत्र बना: ' + r.session.sessionId);
          renderTeacherPanel();
        });
      };
    };

    Array.prototype.forEach.call(document.querySelectorAll('[data-conduct]'), function (n) {
      n.onclick = function () {
        global.Attendance.updateSession(A.data, n.getAttribute('data-conduct'), { status: 'CONDUCTED' }, t.id);
        global.Skills.pushAudit(A.data, { action: 'session_status_change', actorId: t.id, actorRole: 'Teacher', newStatus: 'CONDUCTED', reason: n.getAttribute('data-conduct') });
        A.saveClassSessions().then(function () { return A.saveAuditLog(); }).then(renderTeacherPanel);
      };
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-cancel]'), function (n) {
      n.onclick = function () {
        global.Attendance.updateSession(A.data, n.getAttribute('data-cancel'), { status: 'CANCELLED' }, t.id);
        global.Skills.pushAudit(A.data, { action: 'session_status_change', actorId: t.id, actorRole: 'Teacher', newStatus: 'CANCELLED', reason: n.getAttribute('data-cancel') });
        A.saveClassSessions().then(function () { return A.saveAuditLog(); }).then(renderTeacherPanel);
      };
    });

    Array.prototype.forEach.call(document.querySelectorAll('[data-register]'), function (n) {
      n.onclick = function () {
        var session = null;
        (A.data.classSessions || []).forEach(function (s) { if (s.sessionId === n.getAttribute('data-register')) session = s; });
        if (!session) return;
        if (session.status !== 'CONDUCTED') {
          return A.toast('पहले सत्र को "आयोजित" चिह्नित करें, फिर उपस्थिति भरें।', 'err');
        }
        attendanceRegisterModal(session, t, function () { renderTeacherPanel(); });
      };
    });

    Array.prototype.forEach.call(document.querySelectorAll('[data-followup]'), function (n) {
      n.onclick = function () {
        var child = A.getProfile(n.getAttribute('data-followup'));
        A.openModal(
          '<h3>सहायक अनुवर्ती नोट (Follow-up)</h3>' +
          '<p class="muted">बच्चा: <strong>' + esc(child.name) + '</strong> — सहायक टिप्पणी दर्ज करें। ' +
          'यहाँ संवेदनशील व्यक्तिगत जानकारी न लिखें।</p>' +
          '<input class="field" id="fuNote" placeholder="जैसे: परिवार से बात की गई, अगले सत्र में विशेष सहायता">' +
          '<div class="modal-actions"><button class="btn btn-ghost" id="fuCancel">रद्द</button>' +
          '<button class="btn btn-primary" id="fuSave">दर्ज करें</button></div>');
        el('fuCancel').onclick = A.closeModal;
        el('fuSave').onclick = function () {
          A.data.followups = A.data.followups || [];
          A.data.followups.push({
            id: 'FUP-' + Date.now().toString(36), studentId: child.studentId, childId: child.id,
            note: el('fuNote').value.trim(), by: t.name, byRole: 'Teacher', at: Date.now(), resolved: false
          });
          A.saveFollowups().then(function () {
            A.closeModal();
            A.toast('सहायक नोट दर्ज हो गया।');
            renderTeacherPanel();
          });
        };
      };
    });

    /* शिक्षक: भौतिक दस्तावेज़ जाँच की पुष्टि भेजें (अंतिम स्वीकृति शिक्षक नहीं दे सकते) */
    Array.prototype.forEach.call(document.querySelectorAll('[data-verify]'), function (n) {
      n.onclick = function () {
        var childId = n.getAttribute('data-verify');
        var child = A.getProfile(childId);
        A.openModal(
          '<h3>पहचान सत्यापन भेजें (Verification)</h3>' +
          '<p class="muted">बच्चा: <strong>' + esc(child ? child.name : '') + '</strong></p>' +
          '<p class="note">कृपया बच्चे की पहचान का उपयुक्त दस्तावेज़ <strong>भौतिक रूप से जाँचें</strong>। ' +
            'दस्तावेज़ का <strong>कोई नंबर, फ़ोटो या कॉपी यहाँ दर्ज/संग्रहित नहीं होती</strong> — ' +
            'केवल जाँच की पुष्टि दर्ज होती है। अंतिम स्वीकृति केंद्र व्यवस्थापक देंगे।</p>' +
          '<label class="check-row mandatory"><input type="checkbox" id="vfConfirm">' +
            '<span>मैंने बच्चे की पहचान का दस्तावेज़ भौतिक रूप से देखा और जाँचा है। <span class="req">*</span></span></label>' +
          '<label class="field-label">टिप्पणी (वैकल्पिक)</label>' +
          '<input class="field" id="vfNote" placeholder="जैसे: स्कूल ID कार्ड देखा">' +
          '<div class="modal-actions">' +
            '<button class="btn btn-ghost" id="vfCancel">रद्द करें</button>' +
            '<button class="btn btn-primary" id="vfSend">सत्यापन भेजें</button>' +
          '</div>');
        el('vfCancel').onclick = A.closeModal;
        el('vfSend').onclick = function () {
          if (!el('vfConfirm').checked) return A.toast('कृपया जाँच की पुष्टि चेकबॉक्स चुनें।', 'err');
          submitVerification(child, el('vfNote').value.trim() || 'पहचान दस्तावेज़ भौतिक रूप से जाँचा गया').then(function () {
            A.closeModal();
            A.toast('सत्यापन केंद्र व्यवस्थापक को भेज दिया गया। स्थिति: Pending Approval');
            renderTeacherPanel();
          });
        };
      };
    });
  }

  /* उपस्थिति रजिस्टर — सत्र के लिए हर पात्र बच्चे की स्थिति */
  function attendanceRegisterModal(session, teacher, refresh) {
    var A = global.App;
    var Att = global.Attendance;
    var store = { classSessions: A.data.classSessions, attendance: A.data.attendance, profiles: A.data.profiles };
    var children = Att.eligibleChildren(store, session);

    function rowsHtml() {
      return children.map(function (c) {
        var rec = Att.findAttendance(A.data, session.sessionId, c.studentId || c.id);
        var st = rec ? rec.status : null;
        return '<div class="sign-row">' +
          '<div class="grow"><strong>' + esc(c.name) + '</strong> <span class="small muted">' + esc(c.studentId || '') + '</span></div>' +
          (st
            ? '<span class="chip ' + (st === 'PRESENT' ? 'on' : (st === 'EXCUSED' ? 'id-pending' : 'off')) + '">' + esc(Att.ATT_HI[st]) + '</span>'
            : '<span class="chip id-pending">दर्ज नहीं</span>') +
          '<button class="btn btn-green small-btn" data-mark="' + esc(c.studentId || c.id) + '" data-st="PRESENT">उपस्थित</button>' +
          '<button class="btn btn-danger small-btn" data-mark="' + esc(c.studentId || c.id) + '" data-st="ABSENT">अनुपस्थित</button>' +
          '<button class="btn btn-outline small-btn" data-mark="' + esc(c.studentId || c.id) + '" data-st="EXCUSED">स्वीकृत</button>' +
          (rec ? '<button class="btn btn-ghost small-btn" data-correct="' + esc(rec.attendanceId) + '">सुधारें</button>' : '') +
        '</div>';
      }).join('');
    }

    A.openModal(
      '<h3>उपस्थिति रजिस्टर — ' + esc(session.sessionId) + '</h3>' +
      '<p class="muted small">' + esc(session.date) + ' · ' + esc((C.moduleById(session.moduleId) || {}).title || '') + ' · ' + esc(session.topic || '') + '</p>' +
      '<div id="regRows">' + rowsHtml() + '</div>' +
      '<p class="note small">नियम: हर बच्चे की उपस्थिति अलग दर्ज होती है; रद्द सत्र में उपस्थिति नहीं; ' +
        'सुधार पर मूल प्रविष्टि और इतिहास सुरक्षित रहता है।</p>' +
      '<div class="modal-actions"><button class="btn btn-primary" id="regClose">बंद करें</button></div>');

    el('regClose').onclick = function () { A.closeModal(); if (refresh) refresh(); };
    bindMark();
    function bindMark() {
      Array.prototype.forEach.call(document.querySelectorAll('[data-mark]'), function (n) {
        n.onclick = function () {
          var r = Att.markAttendance(A.data, {
            sessionId: session.sessionId,
            studentId: n.getAttribute('data-mark'),
            status: n.getAttribute('data-st'),
            recordedBy: teacher.name
          });
          if (!r.ok) return A.toast(r.reason, 'err');
          global.Skills.pushAudit(A.data, {
            action: 'attendance_recorded', studentId: r.record.studentId,
            moduleId: session.moduleId, actorId: teacher.id, actorRole: 'Teacher',
            newStatus: r.record.status, reason: session.sessionId
          });
          A.saveAttendance().then(function () { return A.saveAuditLog(); }).then(function () {
            A.toast('उपस्थिति दर्ज: ' + Att.ATT_HI[r.record.status]);
            el('regRows').innerHTML = rowsHtml();
            bindMark();
          });
        };
      });
      Array.prototype.forEach.call(document.querySelectorAll('[data-correct]'), function (n) {
        n.onclick = function () {
          var attId = n.getAttribute('data-correct');
          A.openModal(
            '<h3>उपस्थिति सुधारें (Correction)</h3>' +
            '<p class="muted">मूल प्रविष्टि सुरक्षित रहेगी; सुधार इतिहास में दर्ज होगा।</p>' +
            '<select class="field" id="corrStatus">' + Att.ATTENDANCE_STATUSES.map(function (s) {
              return '<option value="' + s + '">' + Att.ATT_HI[s] + '</option>';
            }).join('') + '</select>' +
            '<input class="field" id="corrReason" placeholder="सुधार का कारण (अनिवार्य)">' +
            '<div class="modal-actions"><button class="btn btn-ghost" id="corrCancel">रद्द</button>' +
            '<button class="btn btn-primary" id="corrSave">सुधार दर्ज करें</button></div>');
          el('corrCancel').onclick = function () { A.closeModal(); };
          el('corrSave').onclick = function () {
            var reason = el('corrReason').value.trim();
            if (reason.length < 3) return A.toast('सुधार का कारण अनिवार्य है।', 'err');
            var r = Att.correctAttendance(A.data, attId, el('corrStatus').value, teacher.name, reason);
            if (!r.ok) return A.toast(r.reason, 'err');
            global.Skills.pushAudit(A.data, {
              action: 'attendance_correction', studentId: r.record.studentId,
              actorId: teacher.id, actorRole: 'Teacher',
              prevStatus: r.record.corrections[r.record.corrections.length - 1].from,
              newStatus: r.record.status, reason: reason
            });
            A.saveAttendance().then(function () { return A.saveAuditLog(); }).then(function () {
              A.toast('सुधार दर्ज हो गया।');
              A.closeModal();
              el('regRows').innerHTML = rowsHtml();
              bindMark();
            });
          };
        };
      });
    }
  }

  function renderDashboard() {
    var all = global.App.data.profiles;
    var total = all.length;
    var active = activeProfiles().length;
    var completed = all.filter(isCompleteProfile).length;

    var moduleStats = C.modules.map(function (mod) {
      var completedCount = 0;
      var startedCount = 0;
      all.forEach(function (p) {
        var mp = moduleProgress(p, mod);
        if (mp.completed) completedCount++;
        else if (mp.done > 0) startedCount++;
      });
      return { mod: mod, completedCount: completedCount, startedCount: startedCount };
    });

    var pending = 0;
    all.forEach(function (p) {
      if (p.active === false) return;
      C.modules.forEach(function (mod) {
        var mp = moduleProgress(p, mod);
        if (!mp.completed) pending++;
      });
    });

    var recent = all.slice().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); }).slice(0, 5);

    var classCounts = {};
    var photoConsentYes = 0, photoConsentNo = 0;
    all.forEach(function (p) {
      var key = p.className ? String(p.className) : '—';
      classCounts[key] = (classCounts[key] || 0) + 1;
      var cons = global.App.consentOf(p);
      if (cons.photoConsent === true) photoConsentYes++;
      else photoConsentNo++;
    });
    var classHtml = Object.keys(classCounts).sort(function (a, b) {
      if (a === '—') return 1;
      if (b === '—') return -1;
      return parseInt(a, 10) - parseInt(b, 10);
    }).map(function (k) {
      return '<div class="class-chip"><strong>' + (k === '—' ? 'कक्षा दर्ज नहीं' : 'कक्षा ' + k) + '</strong>' +
        '<span>' + classCounts[k] + ' बच्चे</span></div>';
    }).join('') || '<p class="muted small">अभी कोई रिकॉर्ड नहीं।</p>';

    adminShell('एक नज़र में पूरी जानकारी',
      '<div class="stat-grid">' +
        '<div class="stat-card"><div class="stat-icon">' + IC('people') + '</div>' +
          '<div class="stat-num">' + total + '</div><div class="stat-label">कुल पंजीकृत बच्चे</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('check') + '</div>' +
          '<div class="stat-num">' + completed + '</div><div class="stat-label">पूरी प्रोफ़ाइल</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('shield') + '</div>' +
          '<div class="stat-num">' + active + '</div><div class="stat-label">सक्रिय प्रोफ़ाइल</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('clock') + '</div>' +
          '<div class="stat-num">' + pending + '</div><div class="stat-label">बाकी सीखने के अध्याय</div></div>' +
      '</div>' +

      '<h3 class="section-title">कक्षा-वार बच्चे (Class-wise counts)</h3>' +
      '<div class="card"><div class="class-grid">' + classHtml + '</div>' +
        '<p class="small muted">फ़ोटो-सहमति: ' + photoConsentYes + ' बच्चों के लिए दर्ज, ' + photoConsentNo +
        ' बच्चों के लिए दर्ज नहीं/वापस ली गई। विवरण हर बच्चे की प्रोफ़ाइल में देखें।</p>' +
      '</div>' +

      '<h3 class="section-title">अध्याय पूर्णता सारांश</h3>' +
      '<div class="card">' +
        moduleStats.map(function (m) {
          return '<div class="bar-row">' +
            '<div class="bar-label"><span class="mini-icon">' + IC(m.mod.icon) + '</span>' + esc(m.mod.title) + '</div>' +
            '<div class="progress tall"><div class="progress-fill" style="width:' +
              (total ? Math.round((m.completedCount / total) * 100) : 0) + '%;background:' + m.mod.color + '"></div></div>' +
            '<div class="bar-num">' + m.completedCount + ' / ' + total + ' पूरा</div>' +
          '</div>';
        }).join('') +
      '</div>' +

      '<h3 class="section-title">हाल की गतिविधि</h3>' +
      '<div class="card">' +
        (recent.length
          ? '<ul class="point-list">' + recent.map(function (p) {
              return '<li><span class="tick">' + IC('people') + '</span><strong>' + esc(p.name) + '</strong> — ' +
                esc((global.App.dreamOf(p.dream) || {}).label || 'सपना नहीं चुना') +
                ' · अंतिम गतिविधि: ' + global.App.formatDate(p.updatedAt) + '</li>';
            }).join('') + '</ul>'
          : '<p class="muted">अभी कोई रिकॉर्ड नहीं है। बच्चों की प्रोफ़ाइल बनाएँ।</p>') +
      '</div>' +

      '<div class="row-actions">' +
        '<button class="btn btn-primary big" data-go="#/admin/children">' + IC('people') + ' बच्चों के रिकॉर्ड</button>' +
        '<button class="btn btn-outline big" id="csvBtn">' + IC('download') + ' CSV निर्यात</button>' +
        '<button class="btn btn-outline big" id="backupBtn">' + IC('save') + ' बैकअप</button>' +
      '</div>'
    );

    el('csvBtn').onclick = exportCsv;
    el('backupBtn').onclick = backup;
  }

  /* ================= मास्टर डैशबोर्ड — सभी गतिविधियाँ ================= */
  function allActivities() {
    var list = [];
    C.modules.forEach(function (mod) {
      mod.steps.forEach(function (step) {
        if ((step.type === 'activity' || step.type === 'practical') && step.activity) {
          list.push({
            id: step.activity.id,
            title: step.activity.title,
            moduleId: mod.id,
            moduleTitle: mod.title,
            color: mod.color
          });
        }
      });
    });
    return list;
  }

  function activityLog() {
    var A = global.App;
    var events = [];
    A.data.profiles.forEach(function (p) {
      if (!p.progress) return;
      Object.keys(p.progress).forEach(function (mid) {
        var pr = p.progress[mid];
        if (!pr || !pr.activities) return;
        Object.keys(pr.activities).forEach(function (aid) {
          var ts = pr.activities[aid];
          if (typeof ts !== 'number') return;
          events.push({ name: p.name, profileId: p.id, moduleId: mid, activityId: aid, ts: ts });
        });
      });
    });
    events.sort(function (a, b) { return b.ts - a.ts; });
    return events;
  }

  /* पहचान स्वीकृति — सभी केंद्र (स्थानीय + आयातित लैब डेटा) */
  function approvalAcrossCentresHtml(localProfiles) {
    var A = global.App;
    var rows = [];
    localProfiles.forEach(function (p) {
      rows.push({ centre: (A.data.settings && A.data.settings.labName) || 'यह डिवाइस', name: p.name, ref: 'local:' + p.id, p: p });
    });
    (A.data.labs || []).forEach(function (lab) {
      (lab.profiles || []).forEach(function (p) {
        rows.push({ centre: lab.name, name: p.name, ref: 'lab:' + lab.id + ':' + (p.id || p.name), p: p });
      });
    });
    if (!rows.length) {
      return '<div class="card"><p class="muted">अभी कोई रिकॉर्ड नहीं।</p></div>';
    }
    var body = rows.map(function (r) {
      var idn = A.identityOf(r.p);
      return '<tr>' +
        '<td>' + esc(r.centre) + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong></td>' +
        '<td>' + identityChip(r.p) + '</td>' +
        '<td><span class="small">' + esc(idn.verifiedByName || '—') + (idn.verifiedAt ? ' · ' + esc(A.formatDate(idn.verifiedAt)) : '') + '</span></td>' +
        '<td><span class="small">' + esc(idn.reviewedBy || '—') + (idn.reviewedAt ? ' · ' + esc(A.formatDate(idn.reviewedAt)) : '') + '</span></td>' +
        '<td class="row-actions tight action-col">' +
          '<button class="btn btn-outline small-btn" data-ovr="' + esc(r.ref) + '">बदलें/रद्द करें</button>' +
        '</td>' +
      '</tr>';
    }).join('');
    return '<div class="card table-card"><table class="records"><thead><tr>' +
      '<th>केंद्र (Centre)</th><th>बच्चा</th><th>स्थिति</th><th>शिक्षक सत्यापन</th><th>निर्णय</th><th>कार्य (Master)</th>' +
      '</tr></thead><tbody>' + body + '</tbody></table>' +
      '<p class="small muted">मास्टर व्यवस्थापक सभी केंद्रों के सत्यापन/स्वीकृति इतिहास देख और निर्णय बदल/रद्द कर सकती हैं — हर बदलाव कारण सहित इतिहास में दर्ज होता है।</p></div>';
  }

  function renderMaster() {
    var A = global.App;

    /* गेट 1: मास्टर पासवर्ड अभी बना नहीं */
    if (!A.hasMaster()) {
      adminShell('मास्टर व्यवस्थापक — पहली बार सेटअप',
        '<div class="card login-card">' +
          '<div class="admin-badge big">' + IC('medal') + '</div>' +
          '<h2>मास्टर व्यवस्थापक: Dr Deepa Shukla</h2>' +
          '<p class="muted">भूमिका: <strong>Master Administrator</strong>। पहली बार यहाँ अपना ' +
            '<strong>मास्टर पासवर्ड स्वयं सेट</strong> करें। यह पासवर्ड सुरक्षित hash रूप में ' +
            'इसी कंप्यूटर पर सहेजा जाएगा — कोड में कहीं नहीं होता, इंटरनेट पर नहीं जाता।</p>' +
          '<label class="field-label">मास्टर पासवर्ड (कम से कम 6 अक्षर)</label>' +
          '<input class="field" type="password" id="msPw1" placeholder="नया मास्टर पासवर्ड">' +
          '<label class="field-label">मास्टर पासवर्ड दोबारा</label>' +
          '<input class="field" type="password" id="msPw2">' +
          '<button class="btn btn-primary big" id="msCreate">मास्टर पासवर्ड सेट करें</button>' +
          '<p class="note">पासवर्ड भूल जाने पर सेटिंग्स से दोबारा सेट किया जा सकता है। ' +
            'यह कंप्यूटर बंद करने के बाद भी सुरक्षित रहता है।</p>' +
        '</div>');
      el('msCreate').onclick = function () {
        var a = el('msPw1').value, b = el('msPw2').value;
        if (a.length < 6) return A.toast('मास्टर पासवर्ड कम से कम 6 अक्षर का रखें।', 'err');
        if (a !== b) return A.toast('पासवर्ड मेल नहीं खाते।', 'err');
        var salt = global.UjHash.makeSalt();
        var s = A.data.settings;
        s.masterSalt = salt;
        s.masterHash = global.UjHash.hashPassword(a, salt);
        A.saveSettings().then(function () {
          A.state.masterLoggedIn = true;
          A.state.teacherId = null;
          A.state.teacherName = null;
          A.toast('मास्टर डैशबोर्ड तैयार है!');
          renderMaster();
        });
      };
      return;
    }

    /* गेट 2: मास्टर लॉगिन */
    if (!A.state.masterLoggedIn) {
      adminShell('मास्टर डैशबोर्ड — लॉगिन',
        '<div class="card login-card">' +
          '<div class="admin-badge big">' + IC('medal') + '</div>' +
          '<h2>मास्टर व्यवस्थापक लॉगिन</h2>' +
          '<p class="muted">सभी गतिविधियाँ देखने के लिए मास्टर पासवर्ड डालें।</p>' +
          '<label class="field-label">मास्टर पासवर्ड</label>' +
          '<input class="field" type="password" id="msLogin" placeholder="मास्टर पासवर्ड">' +
          '<button class="btn btn-primary big" id="msLoginBtn">देखें</button>' +
        '</div>');
      var doLogin = function () {
        if (A.verifyMaster(el('msLogin').value)) {
          A.state.masterLoggedIn = true;
          A.state.teacherId = null;
          A.state.teacherName = null;
          A.toast('मास्टर डैशबोर्ड खुल गया।');
          renderMaster();
        } else {
          A.toast('मास्टर पासवर्ड गलत है।', 'err');
        }
      };
      el('msLoginBtn').onclick = doLogin;
      el('msLogin').onkeydown = function (e) { if (e.key === 'Enter') doLogin(); };
      el('msLogin').focus();
      return;
    }

    /* डैशबोर्ड */
    var acts = allActivities();
    var profiles = A.data.profiles;
    var events = activityLog();

    var totalSlots = acts.length * profiles.length;
    var doneSlots = events.length;
    var todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
    var todayCount = events.filter(function (e) { return e.ts >= todayStart.getTime(); }).length;

    /* गतिविधि-वार सारांश */
    var actRows = acts.map(function (act) {
      var doneBy = 0, lastTs = 0;
      profiles.forEach(function (p) {
        var pr = p.progress && p.progress[act.moduleId];
        if (pr && pr.activities && pr.activities[act.id]) {
          doneBy++;
          var ts = pr.activities[act.id];
          if (typeof ts === 'number' && ts > lastTs) lastTs = ts;
        }
      });
      var pending = profiles.length - doneBy;
      return '<tr>' +
        '<td><span class="mini-icon" style="background:' + act.color + '22;border-radius:8px;padding:4px;display:inline-block;width:30px;height:30px">' +
          IC(C.moduleById(act.moduleId).icon) + '</span></td>' +
        '<td><strong>' + esc(act.title) + '</strong><br><span class="small muted">' + esc(act.moduleTitle) + '</span></td>' +
        '<td><span class="chip on">' + doneBy + ' पूरी</span></td>' +
        '<td><span class="chip ' + (pending > 0 ? 'off' : 'on') + '">' + pending + ' बाकी</span></td>' +
        '<td>' + (lastTs ? esc(A.formatDate(lastTs)) : '—') + '</td>' +
      '</tr>';
    }).join('');

    /* मैट्रिक्स: बच्चे × गतिविधियाँ */
    var matrixHead = '<tr><th class="sticky">बच्चे का नाम</th>' + acts.map(function (a) {
      return '<th class="matrix-col" title="' + esc(a.title) + '">' + esc(a.title.replace(/ .*/, '')) + '<br><span class="tiny">' + esc(a.moduleTitle.split(' ')[0]) + '</span></th>';
    }).join('') + '<th>कुल</th></tr>';

    var matrixRows = profiles.map(function (p) {
      var cells = acts.map(function (act) {
        var pr = p.progress && p.progress[act.moduleId];
        var ts = pr && pr.activities && pr.activities[act.id];
        return '<td class="matrix-cell">' + (ts ? '<span class="tick-ok" title="' + (typeof ts === 'number' ? esc(A.formatDate(ts)) : 'पूरा') + '">' + IC('check') + '</span>' : '<span class="tick-no">—</span>') + '</td>';
      }).join('');
      var myDone = acts.filter(function (act) {
        var pr = p.progress && p.progress[act.moduleId];
        return pr && pr.activities && pr.activities[act.id];
      }).length;
      return '<tr><td class="sticky"><strong>' + esc(p.name) + '</strong><br><span class="tiny muted">' + esc(A.classLabel(p.className) || 'कक्षा दर्ज नहीं') + '</span></td>' +
        cells + '<td><strong>' + myDone + '/' + acts.length + '</strong></td></tr>';
    }).join('');

    /* गतिविधि लॉग */
    var logRows = events.slice(0, 30).map(function (e) {
      var act = acts.filter(function (a) { return a.id === e.activityId; })[0];
      var mod = C.moduleById(e.moduleId);
      return '<tr>' +
        '<td>' + esc(A.formatDate(e.ts)) + '</td>' +
        '<td><strong>' + esc(e.name) + '</strong></td>' +
        '<td>' + esc(act ? act.title : e.activityId) + '</td>' +
        '<td><span class="tiny" style="color:' + (mod ? mod.color : '#666') + '">' + esc(mod ? mod.title : e.moduleId) + '</span></td>' +
      '</tr>';
    }).join('');

    adminShell('मास्टर डैशबोर्ड — सभी गतिविधियाँ (Master Dashboard)',
      '<div class="stat-grid">' +
        '<div class="stat-card"><div class="stat-icon">' + IC('people') + '</div>' +
          '<div class="stat-num">' + profiles.length + '</div><div class="stat-label">कुल बच्चे</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('hand') + '</div>' +
          '<div class="stat-num">' + acts.length + '</div><div class="stat-label">कुल गतिविधियाँ (सभी अध्याय)</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('check') + '</div>' +
          '<div class="stat-num">' + doneSlots + '</div><div class="stat-label">पूरी हुई गतिविधियाँ (कुल)</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('clock') + '</div>' +
          '<div class="stat-num">' + Math.max(0, totalSlots - doneSlots) + '</div><div class="stat-label">बाकी गतिविधियाँ</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('medal') + '</div>' +
          '<div class="stat-num">' + todayCount + '</div><div class="stat-label">आज पूरी हुईं</div></div>' +
      '</div>' +

      '<h3 class="section-title">गतिविधि-वार सारांश (Activity-wise Summary)</h3>' +
      '<div class="card table-card">' +
        '<table class="records"><thead><tr>' +
          '<th></th><th>गतिविधि</th><th>पूरी</th><th>बाकी</th><th>अंतिम बार</th>' +
        '</tr></thead><tbody>' + actRows + '</tbody></table>' +
      '</div>' +

      '<h3 class="section-title">गतिविधि मैट्रिक्स — किसने क्या किया (Who did what)</h3>' +
      '<div class="card table-card matrix-wrap">' +
        (profiles.length
          ? '<table class="records matrix"><thead>' + matrixHead + '</thead><tbody>' + matrixRows + '</tbody></table>'
          : '<p class="muted">अभी कोई बच्चा पंजीकृत नहीं है।</p>') +
      '</div>' +

      '<h3 class="section-title">गतिविधि लॉग (Activity Log — नवीनतम 30)</h3>' +
      '<div class="card table-card">' +
        (logRows
          ? '<table class="records"><thead><tr><th>दिनांक</th><th>बच्चा</th><th>गतिविधि</th><th>अध्याय</th></tr></thead><tbody>' + logRows + '</tbody></table>'
          : '<p class="muted">अभी कोई गतिविधि दर्ज नहीं हुई।</p>') +
      '</div>' +

      '<h3 class="section-title">शिक्षक-वार रिपोर्ट (Teacher-wise Report)</h3>' +
      '<div class="card table-card">' +
        ((A.data.teachers || []).length
          ? '<table class="records"><thead><tr><th>शिक्षक</th><th>विषय</th><th>असाइन बच्चे</th><th>गतिविधियाँ पूरी</th><th>सत्र दर्ज</th><th>कक्षाएँ</th></tr></thead><tbody>' +
            (A.data.teachers || []).map(function (t) {
              var assigned = profiles.filter(function (p) { return p.teacherId === t.id; });
              var done = 0;
              assigned.forEach(function (p) {
                acts.forEach(function (a) {
                  var pr = p.progress && p.progress[a.moduleId];
                  if (pr && pr.activities && pr.activities[a.id]) done++;
                });
              });
              var ses = (A.data.sessions || []).filter(function (s) { return s.teacherId === t.id; }).length;
              return '<tr><td><strong>' + esc(t.name) + '</strong><br><span class="small muted">@' + esc(t.username) + '</span></td>' +
                '<td>' + esc(t.subjects || '—') + '</td>' +
                '<td>' + assigned.length + '</td>' +
                '<td>' + done + '</td>' +
                '<td>' + ses + '</td>' +
                '<td>' + esc(t.classes || '—') + '</td></tr>';
            }).join('') + '</tbody></table>'
          : '<p class="muted">अभी कोई शिक्षक प्रोफ़ाइल नहीं बनी। "शिक्षक प्रोफ़ाइल" टैब से बनाएँ।</p>') +
      '</div>' +

      '<h3 class="section-title">हस्ताक्षर प्रबंधन (Signature Management — Master Admin)</h3>' +
      '<div class="card">' +
        '<p class="muted small">केवल <strong>स्पष्ट रूप से अधिकृत</strong> हस्ताक्षर प्रमाणपत्र पर छपते हैं। ' +
          'कोई काल्पनिक हस्ताक्षर नहीं बनाया जाता — अनुमति न होने पर सादी रेखा दिखती है।</p>' +
        '<div id="signList">' +
          ((A.data.signatories || []).length
            ? (A.data.signatories || []).map(function (sg) {
                return '<div class="sign-row">' +
                  '<div class="sign-img">' + (sg.image ? '<img src="' + sg.image + '" alt="signature">' : '<span class="muted small">कोई छवि नहीं</span>') + '</div>' +
                  '<div class="grow"><strong>' + esc(sg.name) + '</strong><br><span class="small muted">' + esc(sg.designation) + '</span></div>' +
                  (sg.approved
                    ? '<span class="chip on">अधिकृत (Authorised)</span>'
                    : '<span class="chip off">अनधिकृत (Not authorised)</span>') +
                  '<button class="btn ' + (sg.approved ? 'btn-ghost' : 'btn-green') + ' small-btn" data-sgtoggle="' + esc(sg.id) + '">' +
                    (sg.approved ? 'अनुमति रद्द करें' : 'अनुमति दें (Authorise)') + '</button>' +
                  '<button class="btn btn-ghost small-btn" data-sgdel="' + esc(sg.id) + '">हटाएँ</button>' +
                '</div>';
              }).join('')
            : '<p class="muted small">अभी कोई हस्ताक्षरकर्ता नहीं जोड़ा गया।</p>') +
        '</div>' +
        '<button class="btn btn-primary" id="sgAdd">' + IC('edit') + ' नया हस्ताक्षरकर्ता जोड़ें</button>' +
      '</div>' +

      '<h3 class="section-title">प्रमाणपत्र रजिस्टर (Certificate Register)</h3>' +
      '<div class="card table-card">' +
        ((A.data.certificates || []).length
          ? '<table class="records"><thead><tr>' +
            '<th>प्रमाणपत्र ID</th><th>बच्चा (Student ID)</th><th>मॉड्यूल</th><th>पूर्णता तिथि</th><th>जारी तिथि</th><th>अधिकृत अनुमोदक</th><th>स्थिति</th>' +
            '</tr></thead><tbody>' +
            (A.data.certificates || []).map(function (c) {
              return '<tr>' +
                '<td><strong>' + esc(c.certId) + '</strong></td>' +
                '<td>' + esc(c.childName) + '<br><span class="small muted">' + esc(c.studentId || '—') + '</span></td>' +
                '<td>' + esc(c.moduleName || c.moduleCode) + '</td>' +
                '<td>' + esc(A.formatDate(c.completionDate)) + '</td>' +
                '<td>' + esc(A.formatDate(c.issueDate)) + '</td>' +
                '<td>' + esc(c.approverName) + '</td>' +
                '<td><span class="chip on">' + esc(c.status || 'issued') + '</span></td>' +
              '</tr>';
            }).join('') + '</tbody></table>'
          : '<p class="muted">अभी कोई प्रमाणपत्र जारी नहीं हुआ। प्रमाणपत्र "उपलब्धियाँ" पेज से बनते हैं।</p>') +
        '<p class="small muted">प्रत्येक प्रमाणपत्र ID अद्वितीय है (UJ-कोड-वर्ष-क्रम, जैसे UJ-CB-2026-0001) — डुप्लिकेट नहीं बनते। ' +
          'सार्वजनिक QR सत्यापन अभी उपलब्ध नहीं है (ऑनलाइन पोर्टल नहीं है)।</p>' +
      '</div>' +

      '<h3 class="section-title">प्रमाणपत्र शासन दृश्य (Certification Governance View)</h3>' +
      renderGovernanceSection(profiles) +
      renderSkillRegistrySection() +

      '<h3 class="section-title">पहचान स्वीकृति — सभी केंद्र (Identity Approval Across Centres)</h3>' +
      approvalAcrossCentresHtml(profiles) +

      '<div class="card">' +
        '<h3>' + IC('medal') + ' प्रमाणपत्र सेटिंग (Certificate Setting)</h3>' +
        '<label class="check-row"><input type="checkbox" id="msCertReq"' +
          (A.data.settings && A.data.settings.requireApprovalForCertificate ? ' checked' : '') + '>' +
          '<span><strong>प्रमाणपत्र जारी करने से पहले पहचान स्वीकृति अनिवार्य है</strong><br>' +
          '<span class="muted small">चालू होने पर बिना "Approved" प्रोफ़ाइल को प्रमाणपत्र नहीं मिलेगा। ' +
          'यह सेटिंग केवल मास्टर व्यवस्थापक बदल सकती हैं।</span></span></label>' +
      '</div>' +

      '<div class="row-actions">' +
        '<button class="btn btn-primary big" id="msCsv">' + IC('download') + ' गतिविधि रिपोर्ट (CSV)</button>' +
        '<button class="btn btn-ghost" id="msLock">मास्टर डैशबोर्ड बंद करें</button>' +
      '</div>');

    el('msCsv').onclick = function () { exportActivityCsv(acts); };
    el('msLock').onclick = function () {
      A.state.masterLoggedIn = false;
      A.toast('मास्टर डैशबोर्ड बंद कर दिया गया।');
      renderMaster();
    };
    el('msCertReq').onchange = function () {
      A.data.settings.requireApprovalForCertificate = el('msCertReq').checked;
      A.saveSettings().then(function () {
        global.Skills.pushAudit(A.data, {
          action: 'certificate_policy_change', actorId: A.masterName(),
          actorRole: 'Master Administrator',
          reason: 'प्रमाणपत्र-सेटिंग: ' + (el('msCertReq').checked ? 'पहचान अनिवार्य' : 'पहचान वैकल्पिक')
        });
        A.saveAuditLog();
        A.toast('प्रमाणपत्र सेटिंग सहेज दी गई।');
      });
    };
    /* कौशल रजिस्टर कॉन्फ़िगरेशन सहेजें */
    el('skillCfgSave').onclick = function () {
      A.data.skillConfig = A.data.skillConfig || {};
      global.Skills.REGISTRY.forEach(function (sk) {
        var nameEl = document.querySelector('[data-sname="' + sk.id + '"]');
        var mandEl = document.querySelector('[data-smand="' + sk.id + '"]');
        var actEl = document.querySelector('[data-sactive="' + sk.id + '"]');
        if (!nameEl) return;
        A.data.skillConfig[sk.id] = {
          name: nameEl.value.trim() || sk.name,
          mandatory: mandEl.value === 'yes',
          active: actEl.value === 'yes'
        };
      });
      A.saveSkillConfig().then(function () {
        A.applySkillConfig();
        A.toast('कौशल रजिस्टर सहेज दिया गया (IDs अपरिवर्तित)।');
        renderMaster();
      });
    };
    /* पुनः-जारीकरण (केवल मास्टर, कारण अनिवार्य) */
    Array.prototype.forEach.call(document.querySelectorAll('[data-reissue]'), function (n) {
      n.onclick = function () {
        var oldCertId = n.getAttribute('data-reissue');
        var old = null;
        (A.data.certificates || []).forEach(function (c) { if (c.certId === oldCertId) old = c; });
        if (!old) return A.toast('प्रमाणपत्र नहीं मिला।', 'err');
        A.openModal(
          '<h3>प्रमाणपत्र पुनः-जारीकरण (Authorised Reissue)</h3>' +
          '<p class="muted">पुराना: <strong>' + esc(old.certId) + '</strong> — यह "superseded" चिह्नित होगा; नई अलग ID बनेगी।</p>' +
          '<label class="field-label">कारण (अनिवार्य — दस्तावेज़ीकरण)</label>' +
          '<input class="field" id="reReason" placeholder="जैसे: प्रमाणपत्र क्षतिग्रस्त — नई कॉपी आवश्यक">' +
          '<div class="modal-actions">' +
            '<button class="btn btn-ghost" id="reCancel">रद्द करें</button>' +
            '<button class="btn btn-primary" id="reOk">पुनः-जारी करें</button>' +
          '</div>');
        el('reCancel').onclick = A.closeModal;
        el('reOk').onclick = function () {
          var reason = el('reReason').value.trim();
          if (reason.length < 3) return A.toast('कारण अनिवार्य है।', 'err');
          var p = A.getProfile(old.childId);
          var mod = C.moduleById(old.moduleId);
          if (!p || !mod) return A.toast('रिकॉर्ड अधूरा है।', 'err');
          /* v1.13 सुधार: पहले पात्रता जाँचें — विफल होने पर पुराना जारी प्रमाणपत्र
             "superseded" नहीं होता (मूल व्यवहार सुरक्षित) */
          var preElig = A.checkEligibility(p, mod.id);
          if (!preElig.eligible) {
            return A.toast('पात्रता पूरी नहीं — पुनः-जारी असंभव। पुराना प्रमाणपत्र यथावत है।', 'err');
          }
          var oldStatusBefore = old.status;
          old.status = 'superseded';
          old.supersededAt = Date.now();
          old.supersededReason = reason;
          var rec = A.reissueCertificate(p, mod, reason);
          if (!rec) {
            /* विफलता पर पुरानी स्थिति बहाल */
            old.status = oldStatusBefore;
            delete old.supersededAt;
            delete old.supersededReason;
            return A.toast('पात्रता पूरी नहीं — पुनः-जारी असंभव।', 'err');
          }
          global.Skills.pushAudit(A.data, {
            action: 'certificate_reissue', studentId: old.studentId, moduleId: old.moduleId,
            certId: rec.certId, actorId: A.masterName(), actorRole: 'Master Administrator',
            prevStatus: 'issued', newStatus: 'reissued', reason: reason
          });
          A.saveCertificates().then(function () { return A.saveAuditLog(); }).then(function () {
            A.closeModal();
            A.toast('पुनः-जारी हुआ: ' + rec.certId);
            renderMaster();
          });
        };
      };
    });
    /* हस्ताक्षर प्रबंधन */
    el('sgAdd').onclick = function () {
      var sigData = null;
      A.openModal(
        '<h3>नया हस्ताक्षरकर्ता जोड़ें</h3>' +
        '<p class="note small">केवल वास्तविक और अधिकृत व्यक्ति का हस्ताक्षर अपलोड करें। ' +
          'काल्पनिक हस्ताक्षर न बनाएँ। अपलोड करने के बाद "अनुमति दें" दबाना आवश्यक है।</p>' +
        '<label class="field-label">नाम <span class="req">*</span></label>' +
        '<input class="field" id="sgName" placeholder="जैसे: डॉ. ए. शर्मा">' +
        '<label class="field-label">आधिकारिक पदनाम (Designation) <span class="req">*</span></label>' +
        '<select class="field" id="sgDesig">' +
          '<option value="Chairperson (अध्यक्ष)">Chairperson (अध्यक्ष)</option>' +
          '<option value="President (अध्यक्ष)">President</option>' +
          '<option value="Secretary (सचिव)">Secretary (सचिव)</option>' +
          '<option value="Other (अन्य)">Other (अन्य)</option>' +
        '</select>' +
        '<label class="field-label">हस्ताक्षर छवि (Signature Image)</label>' +
        '<div class="photo-actions">' +
          '<input type="file" id="sgFile" accept="image/*" class="hidden-input">' +
          '<button class="btn btn-outline" id="sgUpload">' + IC('camera') + ' हस्ताक्षर अपलोड करें</button>' +
          '<span class="small muted" id="sgFileName">अभी कोई छवि नहीं</span>' +
        '</div>' +
        '<div class="modal-actions">' +
          '<button class="btn btn-ghost" id="sgCancel">रद्द करें</button>' +
          '<button class="btn btn-primary" id="sgSave">सहेजें</button>' +
        '</div>');
      el('sgUpload').onclick = function () { el('sgFile').click(); };
      el('sgFile').onchange = function (e) {
        var f = e.target.files && e.target.files[0];
        if (!f) return;
        resize(f, 480).then(function (url) {
          sigData = url;
          el('sgFileName').textContent = 'छवि तैयार है';
        });
      };
      el('sgCancel').onclick = A.closeModal;
      el('sgSave').onclick = function () {
        var name = el('sgName').value.trim();
        if (name.length < 2) return A.toast('नाम लिखें।', 'err');
        A.data.signatories = A.data.signatories || [];
        A.data.signatories.push({
          id: 'sg' + Date.now().toString(36),
          name: name,
          designation: el('sgDesig').value,
          image: sigData,
          approved: false,
          approvedBy: null,
          approvedAt: null,
          createdAt: Date.now()
        });
        A.saveSignatories().then(function () {
          A.closeModal();
          A.toast('हस्ताक्षरकर्ता जुड़ा। प्रमाणपत्र पर दिखाने के लिए "अनुमति दें" दबाएँ।');
          renderMaster();
        });
      };
    };
    Array.prototype.forEach.call(document.querySelectorAll('[data-sgtoggle]'), function (n) {
      n.onclick = function () {
        var id = n.getAttribute('data-sgtoggle');
        (A.data.signatories || []).forEach(function (sg) {
          if (sg.id !== id) return;
          sg.approved = !sg.approved;
          sg.approvedBy = sg.approved ? A.masterName() : null;
          sg.approvedAt = sg.approved ? Date.now() : null;
        });
        A.saveSignatories().then(function () {
          A.toast('हस्ताक्षर अनुमति बदल दी गई।');
          renderMaster();
        });
      };
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-sgdel]'), function (n) {
      n.onclick = function () {
        var id = n.getAttribute('data-sgdel');
        A.data.signatories = (A.data.signatories || []).filter(function (sg) { return sg.id !== id; });
        A.saveSignatories().then(function () {
          A.toast('हस्ताक्षरकर्ता हटा दिया गया।');
          renderMaster();
        });
      };
    });
    /* सभी केंद्र — निर्णय बदलें/रद्द करें (कारण अनिवार्य) */
    Array.prototype.forEach.call(document.querySelectorAll('[data-ovr]'), function (n) {
      n.onclick = function () {
        var ref = n.getAttribute('data-ovr');
        var target = null;
        if (ref.indexOf('local:') === 0) {
          target = A.getProfile(ref.slice(6));
        } else {
          var parts = ref.split(':');
          (A.data.labs || []).forEach(function (lab) {
            if (lab.id !== parts[1]) return;
            (lab.profiles || []).forEach(function (p) {
              if ((p.id || p.name) === parts[2]) target = p;
            });
          });
        }
        if (!target) return A.toast('रिकॉर्ड नहीं मिला।', 'err');
        A.openModal(
          '<h3>मास्टर निर्णय — बदलें / रद्द करें</h3>' +
          '<p class="muted">बच्चा: <strong>' + esc(target.name) + '</strong> · वर्तमान: <strong>' + esc(A.identityStatus(target).label) + '</strong></p>' +
          '<label class="field-label">नया निर्णय</label>' +
          '<select class="field" id="ovrDecision">' +
            '<option value="approved">APPROVED (स्वीकृत)</option>' +
            '<option value="not_approved">NOT APPROVED (अस्वीकृत)</option><option value="revoked">REVOKED (रद्द — पहले स्वीकृति रद्द)</option>' +
            '<option value="pending">Pending (फिर से लंबित)</option>' +
          '</select>' +
          '<label class="field-label">कारण (दस्तावेज़ीकरण हेतु अनिवार्य)</label>' +
          '<input class="field" id="ovrReason" placeholder="जैसे: दस्तावेज़ पुनः जाँचा गया">' +
          '<div class="modal-actions">' +
            '<button class="btn btn-ghost" id="ovrCancel">रद्द करें</button>' +
            '<button class="btn btn-primary" id="ovrSave">दर्ज करें</button>' +
          '</div>');
        el('ovrCancel').onclick = A.closeModal;
        el('ovrSave').onclick = function () {
          var dec = el('ovrDecision').value;
          var reason = el('ovrReason').value.trim();
          if (reason.length < 3) return A.toast('कृपया कारण लिखें (दस्तावेज़ीकरण आवश्यक है)।', 'err');
          var idn = ensureIdentity(target);
          idn.status = dec === 'pending' ? 'pending' : dec;
          idn.decision = dec;
          idn.reviewedBy = A.masterName();
          idn.reviewedAt = Date.now();
          idn.reason = reason;
          pushIdentityHistory(target, 'master_override_' + dec, reason, 'Master Administrator', A.masterName());
          var save = ref.indexOf('local:') === 0 ? A.saveProfiles() : A.saveLabs();
          save.then(function () {
            A.closeModal();
            A.toast('मास्टर निर्णय दर्ज हो गया (कारण सहित)।');
            renderMaster();
          });
        };
      };
    });
  }

  function exportActivityCsv(acts) {
    var A = global.App;
    var rows = [];
    var head = ['बच्चे का नाम', 'कक्षा', 'स्कूल'];
    acts.forEach(function (a) { head.push(a.title + ' (' + a.moduleTitle + ')'); });
    head.push('कुल पूरी');
    rows.push(head.map(csvCell).join(','));
    A.data.profiles.forEach(function (p) {
      var row = [p.name, A.classLabel(p.className) || '-', p.school || '-'];
      var done = 0;
      acts.forEach(function (a) {
        var pr = p.progress && p.progress[a.moduleId];
        var ts = pr && pr.activities && pr.activities[a.id];
        if (ts) done++;
        row.push(typeof ts === 'number' ? A.formatDate(ts) : (ts ? 'पूरा' : 'बाकी'));
      });
      row.push(done + '/' + acts.length);
      rows.push(row.map(csvCell).join(','));
    });
    var csv = '\ufeff' + rows.join('\r\n');
    A.download('ujjawal-master-activity-report-' + Date.now() + '.csv', csv, 'text/csv;charset=utf-8');
    A.toast('गतिविधि रिपोर्ट डाउनलोड हो गई।');
  }

  /* ================= लैब डेटा — अपलोड, संकलन और रिपोर्ट ================= */
  var pendingImport = null;

  function labStats(profiles) {
    var acts = allActivities();
    var s = {
      children: profiles.length,
      complete: 0,
      active: 0,
      activitiesDone: 0,
      activitiesTotal: acts.length * profiles.length,
      milestones: 0,
      chaptersDone: 0
    };
    profiles.forEach(function (p) {
      if (isCompleteProfile(p)) s.complete++;
      if (p.active !== false) s.active++;
      s.milestones += Object.keys(p.milestones || {}).length;
      acts.forEach(function (a) {
        var pr = p.progress && p.progress[a.moduleId];
        if (pr && pr.activities && pr.activities[a.id]) s.activitiesDone++;
      });
      C.modules.forEach(function (mod) {
        var pr = p.progress && p.progress[mod.id];
        if (pr && pr.completed) s.chaptersDone++;
      });
    });
    s.pending = s.activitiesTotal - s.activitiesDone;
    s.pct = s.activitiesTotal ? Math.round((s.activitiesDone / s.activitiesTotal) * 100) : 0;
    return s;
  }

  function parseLabBackup(text) {
    var obj = JSON.parse(text);
    var payload = (obj && obj.data) ? obj.data : obj;
    var profiles = payload && Array.isArray(payload.profiles) ? payload.profiles
      : (obj && Array.isArray(obj.profiles) ? obj.profiles : null);
    if (!profiles) throw new Error('इस फ़ाइल में कोई बच्चों का रिकॉर्ड नहीं मिला।');
    var valid = profiles.filter(function (p) { return p && typeof p.name === 'string'; });
    if (!valid.length) throw new Error('फ़ाइल में मान्य रिकॉर्ड नहीं मिले।');
    var labName = (payload && payload.settings && payload.settings.labName) || obj.labName || '';
    return {
      profiles: valid,
      labName: labName,
      settings: (payload && payload.settings) || null,
      classSessions: (payload && Array.isArray(payload.classSessions)) ? payload.classSessions : [],
      attendance: (payload && Array.isArray(payload.attendance)) ? payload.attendance : []
    };
  }

  function masterGate(thenFn) {
    var A = global.App;
    if (A.state.masterLoggedIn) { thenFn(); return; }
    if (!A.hasMaster()) {
      adminShell('लैब डेटा — मास्टर पासवर्ड आवश्यक',
        '<div class="card login-card">' +
          '<div class="admin-badge big">' + IC('medal') + '</div>' +
          '<h2>पहले मास्टर व्यवस्थापक बनाएँ</h2>' +
          '<p class="muted">लैब डेटा अपलोड और रिपोर्ट के लिए मास्टर पासवर्ड चाहिए। ' +
            'पहले "मास्टर डैशबोर्ड" टैब में मास्टर पासवर्ड बनाएँ।</p>' +
          '<button class="btn btn-primary big" data-go="#/admin/master">मास्टर पासवर्ड बनाएँ</button>' +
        '</div>');
      return;
    }
    adminShell('लैब डेटा — मास्टर लॉगिन',
      '<div class="card login-card">' +
        '<div class="admin-badge big">' + IC('medal') + '</div>' +
        '<h2>मास्टर व्यवस्थापक लॉगिन</h2>' +
        '<p class="muted">लैब डेटा अपलोड/रिपोर्ट देखने के लिए मास्टर पासवर्ड डालें।</p>' +
        '<label class="field-label">मास्टर पासवर्ड</label>' +
        '<input class="field" type="password" id="lgLogin">' +
        '<button class="btn btn-primary big" id="lgLoginBtn">आगे बढ़ें</button>' +
      '</div>');
    var doLogin = function () {
      if (A.verifyMaster(el('lgLogin').value)) {
        A.state.masterLoggedIn = true;
        A.state.teacherId = null;
        A.state.teacherName = null;
        A.toast('स्वागत है, मास्टर व्यवस्थापक!');
        thenFn();
      } else {
        A.toast('मास्टर पासवर्ड गलत है।', 'err');
      }
    };
    el('lgLoginBtn').onclick = doLogin;
    el('lgLogin').onkeydown = function (e) { if (e.key === 'Enter') doLogin(); };
  }

  function renderLabs() {
    masterGate(renderLabsBody);
  }

  function renderLabsBody() {
    var A = global.App;
    var labs = A.data.labs || [];

    /* संकलित आँकड़े */
    var totalChildren = 0, totalDone = 0, totalSlots = 0;
    var compareRows = labs.map(function (lab) {
      var s = labStats(lab.profiles || []);
      totalChildren += s.children;
      totalDone += s.activitiesDone;
      totalSlots += s.activitiesTotal;
      return '<tr>' +
        '<td><strong>' + esc(lab.name) + '</strong><br><span class="small muted">' +
          (lab.sourceFile ? esc(lab.sourceFile) : 'स्थानीय डेटा') + '</span></td>' +
        '<td>' + s.children + ' बच्चे</td>' +
        '<td>' + s.activitiesDone + ' / ' + s.activitiesTotal + '</td>' +
        '<td class="pct-cell"><div class="progress tall"><div class="progress-fill" style="width:' + s.pct + '%;background:#43B77A"></div></div>' +
          '<span class="small muted">' + s.pct + '%</span></td>' +
        '<td>' + s.milestones + '</td>' +
        '<td>' + esc(A.formatDate(lab.importedAt)) + '</td>' +
        '<td class="row-actions tight action-col">' +
          '<button class="btn btn-outline small-btn" data-lab="' + esc(lab.id) + '">रिपोर्ट</button>' +
          '<button class="btn btn-ghost small-btn" data-labcsv="' + esc(lab.id) + '">CSV</button>' +
          '<button class="btn btn-ghost small-btn" data-labdel="' + esc(lab.id) + '">हटाएँ</button>' +
        '</td>' +
      '</tr>';
    }).join('');

    var overallPct = totalSlots ? Math.round((totalDone / totalSlots) * 100) : 0;

    adminShell('लैब डेटा — अपलोड, संकलन और रिपोर्ट (Lab Data)',
      '<div class="card upload-card">' +
        '<h3>' + IC('download') + ' लैब कंप्यूटर का डेटा अपलोड करें</h3>' +
        '<p class="muted">हर लैब कंप्यूटर के व्यवस्थापक पैनल → "सेटिंग्स और बैकअप" से बनी ' +
          '<strong>बैकअप (JSON) फ़ाइल</strong> यहाँ चुनें। चुनते ही फ़ाइल की जानकारी दिखेगी, फिर "आयात करें" दबाएँ।</p>' +
        '<div class="photo-actions">' +
          '<input type="file" id="lbFile" accept=".json,application/json" class="hidden-input">' +
          '<button class="btn btn-primary" id="lbChoose">' + IC('save') + ' फ़ाइल चुनें (Select &amp; Upload)</button>' +
          '<button class="btn btn-ghost" id="lbSample">' + IC('file') + ' नमूना फ़ॉर्मेट देखें</button>' +
        '</div>' +
        '<div id="lbPreview"></div>' +
      '</div>' +

      '<h3 class="section-title">संकलित रिपोर्ट — सभी लैब (Compiled Report)</h3>' +
      '<div class="stat-grid">' +
        '<div class="stat-card"><div class="stat-icon">' + IC('lab') + '</div>' +
          '<div class="stat-num">' + labs.length + '</div><div class="stat-label">कुल लैब</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('people') + '</div>' +
          '<div class="stat-num">' + totalChildren + '</div><div class="stat-label">कुल बच्चे (सभी लैब)</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('check') + '</div>' +
          '<div class="stat-num">' + totalDone + '</div><div class="stat-label">गतिविधियाँ पूरी (कुल)</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('clock') + '</div>' +
          '<div class="stat-num">' + Math.max(0, totalSlots - totalDone) + '</div><div class="stat-label">गतिविधियाँ बाकी</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('medal') + '</div>' +
          '<div class="stat-num">' + overallPct + '%</div><div class="stat-label">कुल पूर्णता (सभी लैब)</div></div>' +
      '</div>' +

      '<div class="card table-card">' +
        (labs.length
          ? '<table class="records"><thead><tr>' +
            '<th>लैब</th><th>बच्चे</th><th>गतिविधियाँ</th><th>पूर्णता</th><th>माइलस्टोन</th><th>अंतिम आयात</th><th class="action-col">कार्य</th>' +
            '</tr></thead><tbody>' + compareRows + '</tbody></table>'
          : '<div class="empty-state"><div class="empty-icon">' + IC('lab') + '</div>' +
            '<p class="muted">अभी कोई लैब डेटा अपलोड नहीं हुआ। ऊपर से लैब कंप्यूटर की बैकअप फ़ाइल चुनें।</p></div>') +
      '</div>' +

      '<div class="row-actions">' +
        '<button class="btn btn-primary big" id="lbCompiledCsv"' + (labs.length ? '' : ' disabled') + '>' +
          IC('download') + ' संकलित रिपोर्ट (CSV)</button>' +
        '<button class="btn btn-ghost" id="lbLock">मास्टर डैशबोर्ड बंद करें</button>' +
      '</div>');

    el('lbChoose').onclick = function () { el('lbFile').click(); };
    el('lbFile').onchange = function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      if (file.size > 20 * 1024 * 1024) return A.toast('फ़ाइल बहुत बड़ी है (20 MB से कम होनी चाहिए)।', 'err');
      var reader = new FileReader();
      reader.onerror = function () { A.toast('फ़ाइल नहीं पढ़ी जा सकी।', 'err'); };
      reader.onload = function () {
        try {
          pendingImport = parseLabBackup(reader.result);
          pendingImport.fileName = file.name;
          renderLabPreview();
        } catch (err) {
          pendingImport = null;
          A.toast('फ़ाइल ठीक नहीं है: ' + (err.message || 'मान्य बैकअप फ़ाइल नहीं'), 'err');
        }
      };
      reader.readAsText(file);
    };
    el('lbSample').onclick = function () {
      A.openModal(
        '<h3>मान्य फ़ाइल फ़ॉर्मेट</h3>' +
        '<p class="muted">व्यवस्थापक पैनल → "सेटिंग्स और बैकअप" → "बैकअप बनाएँ" से बनी JSON फ़ाइल:</p>' +
        '<pre class="code-sample">{ "app": "Ujjawal Balmitra",\n  "data": {\n    "settings": { "labName": "Ujjawal Lab 1", ... },\n    "profiles": [ { "name": "...", "className": "...",\n                    "progress": { ... }, "milestones": { ... } } ]\n  } }</pre>' +
        '<p class="small muted">इसी ऐप की बैकअप फ़ाइल स्वीकार होती है। फ़ोटो वैकल्पिक हैं।</p>' +
        '<div class="modal-actions"><button class="btn btn-primary" id="lbSampleClose">ठीक है</button></div>');
      el('lbSampleClose').onclick = A.closeModal;
    };
    el('lbLock').onclick = function () {
      A.state.masterLoggedIn = false;
      A.toast('मास्टर डैशबोर्ड बंद कर दिया गया।');
      renderLabs();
    };
    if (pendingImport) renderLabPreview();

    if (labs.length) {
      el('lbCompiledCsv').onclick = function () { exportCompiledCsv(); };
    }
    Array.prototype.forEach.call(document.querySelectorAll('[data-lab]'), function (n) {
      n.onclick = function () { A.go('#/admin/lab/' + n.getAttribute('data-lab')); };
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-labcsv]'), function (n) {
      n.onclick = function () {
        var lab = findLab(n.getAttribute('data-labcsv'));
        if (lab) exportLabCsv(lab);
      };
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-labdel]'), function (n) {
      n.onclick = function () {
        var lab = findLab(n.getAttribute('data-labdel'));
        if (!lab) return;
        A.openModal('<h3>लैब डेटा हटाएँ?</h3>' +
          '<p class="muted"><strong>' + esc(lab.name) + '</strong> का अपलोड किया गया डेटा हट जाएगा। ' +
          'मूल लैब कंप्यूटर का डेटा सुरक्षित रहेगा (यह केवल रिपोर्ट की प्रति है)।</p>' +
          '<div class="modal-actions">' +
            '<button class="btn btn-ghost" id="labDelCancel">रद्द करें</button>' +
            '<button class="btn btn-danger" id="labDelOk">हाँ, हटाएँ</button>' +
          '</div>');
        el('labDelCancel').onclick = A.closeModal;
        el('labDelOk').onclick = function () {
          A.data.labs = (A.data.labs || []).filter(function (l) { return l.id !== lab.id; });
          A.saveLabs().then(function () {
            A.closeModal();
            A.toast('लैब डेटा हटा दिया गया।');
            renderLabsBody();
          });
        };
      };
    });
  }

  function findLab(id) {
    var labs = global.App.data.labs || [];
    for (var i = 0; i < labs.length; i++) if (labs[i].id === id) return labs[i];
    return null;
  }

  /* अपलोड किए डेटा को इस डिवाइस की प्रोफ़ाइल में सिंक करना
     (ऑफ़लाइन ↔ वेबसाइट डेटा अपलोड से सिंक हो सकता है) */
  function syncProfilesIntoDevice(imported) {
    var A = global.App;
    var added = 0, updated = 0;
    (imported || []).forEach(function (ip) {
      if (!ip || !ip.name) return;
      var local = null;
      for (var i = 0; i < A.data.profiles.length; i++) {
        var lp = A.data.profiles[i];
        if ((ip.id && lp.id === ip.id) || lp.name === ip.name) { local = lp; break; }
      }
      if (local) {
        local.progress = local.progress || {};
        Object.keys(ip.progress || {}).forEach(function (mid) {
          if (!local.progress[mid]) {
            local.progress[mid] = { steps: {}, activities: {}, completed: false, completedAt: null };
          }
          var lp2 = local.progress[mid];
          var rp = ip.progress[mid] || {};
          Object.keys(rp.steps || {}).forEach(function (k) { if (rp.steps[k]) lp2.steps[k] = true; });
          Object.keys(rp.activities || {}).forEach(function (k) {
            var ts = rp.activities[k];
            if (typeof ts !== 'number') ts = ip.updatedAt || Date.now();
            var cur = lp2.activities[k];
            if (!cur || (typeof cur === 'number' && ts > cur)) lp2.activities[k] = ts;
          });
          if (rp.completed) {
            lp2.completed = true;
            lp2.completedAt = lp2.completedAt || rp.completedAt || Date.now();
            var total = 0;
            C.modules.forEach(function (m) { if (m.id === mid) total = m.steps.length; });
            for (var s = 0; s < total; s++) lp2.steps[s] = true;
          }
        });
        local.milestones = local.milestones || {};
        Object.keys(ip.milestones || {}).forEach(function (k) {
          var t = ip.milestones[k];
          if (typeof t !== 'number') t = Date.now();
          if (!local.milestones[k] || t < local.milestones[k]) local.milestones[k] = t;
        });
        if (!local.className && ip.className) local.className = ip.className;
        if (!local.school && ip.school) local.school = ip.school;
        if (!local.dob && ip.dob) local.dob = ip.dob;
        if (!local.dream && ip.dream) local.dream = ip.dream;
        if (!local.photo && ip.photo) local.photo = ip.photo;
        if (!local.consent && ip.consent) local.consent = ip.consent;
        local.updatedAt = Date.now();
        updated++;
      } else {
        var copy = JSON.parse(JSON.stringify(ip));
        if (!copy.id) copy.id = 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1000).toString(36);
        copy.updatedAt = Date.now();
        A.data.profiles.push(copy);
        added++;
      }
    });
    return A.saveProfiles().then(function () {
      return { added: added, updated: updated };
    });
  }

  function renderLabPreview() {
    var A = global.App;
    var box = el('lbPreview');
    if (!box || !pendingImport) return;
    var p = pendingImport;
    var s = labStats(p.profiles);
    var labs = A.data.labs || [];
    box.innerHTML =
      '<div class="import-preview">' +
        '<h4>फ़ाइल की जानकारी — कृपया जाँच लें</h4>' +
        '<div class="consent-grid">' +
          '<div><span class="muted small">फ़ाइल</span><br><strong>' + esc(p.fileName) + '</strong></div>' +
          '<div><span class="muted small">मिले बच्चे</span><br><strong>' + s.children + '</strong></div>' +
          '<div><span class="muted small">गतिविधियाँ पूरी</span><br><strong>' + s.activitiesDone + ' / ' + s.activitiesTotal + '</strong></div>' +
          '<div><span class="muted small">पूर्णता</span><br><strong>' + s.pct + '%</strong></div>' +
        '</div>' +
        '<label class="field-label">लैब का नाम (रिपोर्ट में यही दिखेगा)</label>' +
        '<input class="field" id="lbName" value="' + esc(p.labName || '') + '" placeholder="जैसे: Ujjawal Lab — शाखा 1">' +
        '<label class="field-label">कहाँ सहेजें?</label>' +
        '<select class="field" id="lbTarget">' +
          '<option value="new">नई लैब के रूप में सहेजें</option>' +
          labs.map(function (l) {
            return '<option value="' + esc(l.id) + '">' + esc(l.name) + ' — पुराना डेटा बदलें</option>';
          }).join('') +
        '</select>' +
        '<label class="field-label">डेटा कैसे संभालें? (Sync Options)</label>' +
        '<label class="check-row mandatory"><input type="radio" name="lbMode" value="both" checked>' +
          '<span><strong>सिंक + रिपोर्ट दोनों (सुझाया गया)</strong><br>' +
          '<span class="muted small">डेटा इस डिवाइस की प्रोफ़ाइल में जुड़/अपडेट होगा और लैब रिपोर्ट भी बनेगी।</span></span></label>' +
        '<label class="check-row"><input type="radio" name="lbMode" value="sync">' +
          '<span><strong>केवल सिंक करें</strong><br>' +
          '<span class="muted small">ऑफ़लाइन/वेबसाइट का डेटा इस डिवाइस की प्रोफ़ाइल में सिंक होगा।</span></span></label>' +
        '<label class="check-row"><input type="radio" name="lbMode" value="report">' +
          '<span><strong>केवल रिपोर्ट के लिए सहेजें</strong><br>' +
          '<span class="muted small">प्रोफ़ाइल में कुछ नहीं जुड़ेगा — केवल लैब रिपोर्ट बनेगी।</span></span></label>' +
        '<label class="check-row"><input type="checkbox" id="lbPhotos">' +
          '<span>फ़ोटो भी आयात करें <span class="muted small">(जगह अधिक लगती है — रिपोर्ट के लिए आवश्यक नहीं)</span></span></label>' +
        '<div class="row-actions tight">' +
          '<button class="btn btn-primary big" id="lbImport">' + IC('save') + ' आयात करें (Upload)</button>' +
          '<button class="btn btn-ghost" id="lbCancel">रद्द करें</button>' +
        '</div>' +
      '</div>';

    el('lbCancel').onclick = function () {
      pendingImport = null;
      box.innerHTML = '';
    };
    el('lbImport').onclick = function () {
      var name = el('lbName').value.trim();
      if (name.length < 2) return A.toast('कृपया लैब का नाम लिखें।', 'err');
      var target = el('lbTarget').value;
      var withPhotos = el('lbPhotos').checked;
      var modeSel = document.querySelector('input[name="lbMode"]:checked');
      var mode = modeSel ? modeSel.value : 'both';

      var profiles = JSON.parse(JSON.stringify(p.profiles));
      if (!withPhotos) {
        profiles.forEach(function (pr) { delete pr.photo; });
      }

      var jobs = [];
      var syncResult = null;

      if (mode === 'sync' || mode === 'both') {
        jobs.push(syncProfilesIntoDevice(profiles).then(function (r) { syncResult = r; }));
      }
      if (mode === 'report' || mode === 'both') {
        var rec = {
          id: target === 'new' ? ('lab' + Date.now().toString(36)) : target,
          name: name,
          importedAt: Date.now(),
          sourceFile: p.fileName,
          profiles: profiles,
          classSessions: p.classSessions || [],
          attendance: p.attendance || []
        };
        A.data.labs = (A.data.labs || []).filter(function (l) { return l.id !== rec.id; });
        A.data.labs.push(rec);
        jobs.push(A.saveLabs());
      }

      Promise.all(jobs).then(function () {
        pendingImport = null;
        if (syncResult) {
          A.toast('सिंक हो गया: ' + syncResult.added + ' नए जोड़े, ' + syncResult.updated + ' अपडेट किए।');
        } else {
          A.toast('लैब डेटा आयात हो गया: ' + name);
        }
        renderLabsBody();
      });
    };
  }

  function exportLabCsv(lab) {
    var A = global.App;
    var acts = allActivities();
    var rows = [];
    var head = ['लैब', 'बच्चे का नाम', 'कक्षा', 'स्कूल', 'जन्मतिथि', 'उम्र'];
    acts.forEach(function (a) { head.push(a.title); });
    head.push('गतिविधियाँ पूरी', 'माइलस्टोन');
    rows.push(head.map(csvCell).join(','));
    (lab.profiles || []).forEach(function (p) {
      var age = A.calcAge(p.dob);
      var row = [lab.name, p.name, A.classLabel(p.className) || '-', p.school || '-', p.dob || '-',
        age ? A.formatAge(age) : '-'];
      var done = 0;
      acts.forEach(function (a) {
        var pr = p.progress && p.progress[a.moduleId];
        var ts = pr && pr.activities && pr.activities[a.id];
        if (ts) done++;
        row.push(typeof ts === 'number' ? A.formatDate(ts) : (ts ? 'पूरा' : 'बाकी'));
      });
      row.push(done + '/' + acts.length, Object.keys(p.milestones || {}).length);
      rows.push(row.map(csvCell).join(','));
    });
    var csv = '\ufeff' + rows.join('\r\n');
    A.download('lab-report-' + lab.name.replace(/[^\w\u0900-\u097F-]+/g, '_') + '-' + Date.now() + '.csv',
      csv, 'text/csv;charset=utf-8');
    A.toast('लैब रिपोर्ट डाउनलोड हो गई।');
  }

  function exportCompiledCsv() {
    var A = global.App;
    var rows = [];
    rows.push(['लैब', 'बच्चे', 'पूरी प्रोफ़ाइल', 'गतिविधियाँ पूरी', 'गतिविधियाँ कुल',
      'पूर्णता %', 'माइलस्टोन', 'अध्याय पूरे', 'अंतिम आयात', 'स्रोत फ़ाइल'].map(csvCell).join(','));
    var t = { children: 0, done: 0, total: 0, ms: 0 };
    (A.data.labs || []).forEach(function (lab) {
      var s = labStats(lab.profiles || []);
      t.children += s.children; t.done += s.activitiesDone;
      t.total += s.activitiesTotal; t.ms += s.milestones;
      rows.push([lab.name, s.children, s.complete, s.activitiesDone, s.activitiesTotal,
        s.pct, s.milestones, s.chaptersDone, A.formatDate(lab.importedAt),
        lab.sourceFile || '-'].map(csvCell).join(','));
    });
    rows.push(['कुल (सभी लैब)', t.children, '', t.done, t.total,
      t.total ? Math.round((t.done / t.total) * 100) : 0, t.ms, '', '', ''].map(csvCell).join(','));
    var csv = '\ufeff' + rows.join('\r\n');
    A.download('labs-compiled-report-' + Date.now() + '.csv', csv, 'text/csv;charset=utf-8');
    A.toast('संकलित रिपोर्ट डाउनलोड हो गई।');
  }

  function renderLabReport(id) {
    masterGate(function () {
      var A = global.App;
      var lab = findLab(id);
      if (!lab) { A.go('#/admin/labs'); return; }
      var profiles = lab.profiles || [];
      var s = labStats(profiles);
      var acts = allActivities();

      var actRows = acts.map(function (act) {
        var doneBy = 0, lastTs = 0;
        profiles.forEach(function (p) {
          var pr = p.progress && p.progress[act.moduleId];
          if (pr && pr.activities && pr.activities[act.id]) {
            doneBy++;
            var ts = pr.activities[act.id];
            if (typeof ts === 'number' && ts > lastTs) lastTs = ts;
          }
        });
        return '<tr>' +
          '<td><strong>' + esc(act.title) + '</strong><br><span class="small muted">' + esc(act.moduleTitle) + '</span></td>' +
          '<td><span class="chip on">' + doneBy + ' पूरी</span></td>' +
          '<td><span class="chip ' + (profiles.length - doneBy > 0 ? 'off' : 'on') + '">' + (profiles.length - doneBy) + ' बाकी</span></td>' +
          '<td>' + (lastTs ? esc(A.formatDate(lastTs)) : '—') + '</td>' +
        '</tr>';
      }).join('');

      var classCounts = {};
      profiles.forEach(function (p) {
        var k = p.className ? String(p.className) : '—';
        classCounts[k] = (classCounts[k] || 0) + 1;
      });
      var classHtml = Object.keys(classCounts).sort(function (a, b) {
        if (a === '—') return 1; if (b === '—') return -1;
        return parseInt(a, 10) - parseInt(b, 10);
      }).map(function (k) {
        return '<div class="class-chip"><strong>' + (k === '—' ? 'कक्षा दर्ज नहीं' : 'कक्षा ' + k) + '</strong>' +
          '<span>' + classCounts[k] + ' बच्चे</span></div>';
      }).join('') || '<p class="muted small">कोई रिकॉर्ड नहीं।</p>';

      var childRows = profiles.map(function (p) {
        var age = A.calcAge(p.dob);
        var done = 0;
        acts.forEach(function (a) {
          var pr = p.progress && p.progress[a.moduleId];
          if (pr && pr.activities && pr.activities[a.id]) done++;
        });
        return '<tr>' +
          '<td><strong>' + esc(p.name) + '</strong></td>' +
          '<td>' + esc(A.classLabel(p.className) || '—') + '</td>' +
          '<td>' + esc(p.school || '—') + '</td>' +
          '<td>' + esc(p.dob || '—') + '<br><span class="small muted">' + esc(age ? A.formatAge(age) : '—') + '</span></td>' +
          '<td>' + done + ' / ' + acts.length + '</td>' +
          '<td>' + Object.keys(p.milestones || {}).length + '</td>' +
        '</tr>';
      }).join('');

      adminShell('लैब रिपोर्ट — ' + lab.name,
        '<div class="row-actions">' +
          '<button class="btn btn-ghost" data-go="#/admin/labs">' + IC('back') + ' सभी लैब</button>' +
          '<button class="btn btn-primary" id="lrCsv">' + IC('download') + ' इस लैब की रिपोर्ट (CSV)</button>' +
          '<button class="btn btn-outline" id="lrPrint">' + IC('file') + ' प्रिंट / PDF</button>' +
        '</div>' +

        '<div class="card print-head">' +
          '<h2>' + esc(lab.name) + '</h2>' +
          '<p class="muted">लैब रिपोर्ट · आयात: ' + esc(A.formatDate(lab.importedAt)) +
            (lab.sourceFile ? ' · स्रोत: ' + esc(lab.sourceFile) : '') + '</p>' +
        '</div>' +

        '<div class="stat-grid">' +
          '<div class="stat-card"><div class="stat-icon">' + IC('people') + '</div>' +
            '<div class="stat-num">' + s.children + '</div><div class="stat-label">बच्चे</div></div>' +
          '<div class="stat-card"><div class="stat-icon">' + IC('check') + '</div>' +
            '<div class="stat-num">' + s.complete + '</div><div class="stat-label">पूरी प्रोफ़ाइल</div></div>' +
          '<div class="stat-card"><div class="stat-icon">' + IC('hand') + '</div>' +
            '<div class="stat-num">' + s.activitiesDone + '/' + s.activitiesTotal + '</div><div class="stat-label">गतिविधियाँ पूरी</div></div>' +
          '<div class="stat-card"><div class="stat-icon">' + IC('medal') + '</div>' +
            '<div class="stat-num">' + s.pct + '%</div><div class="stat-label">पूर्णता</div></div>' +
          '<div class="stat-card"><div class="stat-icon">' + IC('trophy') + '</div>' +
            '<div class="stat-num">' + s.milestones + '</div><div class="stat-label">माइलस्टोन</div></div>' +
        '</div>' +

        '<h3 class="section-title">गतिविधि-वार सारांश</h3>' +
        '<div class="card table-card"><table class="records"><thead><tr>' +
          '<th>गतिविधि</th><th>पूरी</th><th>बाकी</th><th>अंतिम बार</th>' +
        '</tr></thead><tbody>' + actRows + '</tbody></table></div>' +

        '<h3 class="section-title">कक्षा-वार बच्चे</h3>' +
        '<div class="card"><div class="class-grid">' + classHtml + '</div></div>' +

        '<h3 class="section-title">बच्चों के रिकॉर्ड</h3>' +
        '<div class="card table-card"><table class="records"><thead><tr>' +
          '<th>नाम</th><th>कक्षा</th><th>स्कूल</th><th>जन्मतिथि / उम्र</th><th>गतिविधियाँ</th><th>माइलस्टोन</th>' +
        '</tr></thead><tbody>' + childRows + '</tbody></table></div>' +
        '<p class="small muted">नोट: यह रिपोर्ट अपलोड की गई बैकअप फ़ाइल से बनी है। ' +
          'मूल लैब कंप्यूटर का डेटा वहीं सुरक्षित है।</p>');

      el('lrCsv').onclick = function () { exportLabCsv(lab); };
      el('lrPrint').onclick = function () { window.print(); };
    });
  }

  /* ================= शिक्षक प्रोफ़ाइल (मास्टर व्यवस्थापक) ================= */
  function renderTeachers() {
    masterGate(renderTeachersBody);
  }

  function renderTeachersBody() {
    var A = global.App;
    var teachers = A.data.teachers || [];

    var rows = teachers.map(function (t) {
      var assigned = A.data.profiles.filter(function (p) { return p.teacherId === t.id; }).length;
      return '<tr>' +
        '<td>' + (t.photo
          ? '<div class="avatar tiny"><img src="' + t.photo + '" alt=""></div>'
          : '<div class="avatar placeholder tiny"><div class="avatar-icon">' + IC('people') + '</div></div>') + '</td>' +
        '<td><strong>' + esc(t.name) + '</strong><br><span class="small muted">@' + esc(t.username) + '</span></td>' +
        '<td>' + esc(t.qualification || '—') + '</td>' +
        '<td>' + esc(t.subjects || '—') + '</td>' +
        '<td>' + esc(t.contact || '—') + '</td>' +
        '<td>' + assigned + ' बच्चे</td>' +
        '<td>' + (t.active ? '<span class="chip on">सक्रिय</span>' : '<span class="chip off">निष्क्रिय</span>') + '</td>' +
        '<td class="row-actions tight action-col">' +
          '<button class="btn btn-outline small-btn" data-tedit="' + esc(t.id) + '">बदलें</button>' +
          '<button class="btn btn-ghost small-btn" data-tdel="' + esc(t.id) + '">हटाएँ</button>' +
        '</td>' +
      '</tr>';
    }).join('');

    adminShell('शिक्षक प्रोफ़ाइल (Teacher Profiles)',
      '<div class="card upload-card">' +
        '<h3>' + IC('people') + ' शिक्षक जोड़ें या बदलें</h3>' +
        '<p class="muted">शिक्षक अपने उपयोगकर्ता नाम और पासवर्ड से लॉगिन कर सकते हैं। ' +
          'वे केवल अपने असाइन किए बच्चों की प्रगति देख और सीखने के सत्र दर्ज कर सकते हैं — ' +
          '<strong>मास्टर व्यवस्थापक के अधिकार नहीं होते।</strong></p>' +
        '<button class="btn btn-primary" id="tcAdd">' + IC('people') + ' नया शिक्षक बनाएँ</button>' +
      '</div>' +

      '<div class="card table-card">' +
        (teachers.length
          ? '<table class="records"><thead><tr><th></th><th>नाम / उपयोगकर्ता नाम</th><th>योग्यता</th><th>विषय</th><th>संपर्क</th><th>असाइन</th><th>स्थिति</th><th class="action-col">कार्य</th></tr></thead><tbody>' + rows + '</tbody></table>'
          : '<div class="empty-state"><div class="empty-icon">' + IC('people') + '</div>' +
            '<p class="muted">अभी कोई शिक्षक प्रोफ़ाइल नहीं बनी। ऊपर से बनाएँ।</p></div>') +
      '</div>' +
      '<p class="small muted">नोट: शिक्षक किसी बच्चे को असाइन करना मास्टर व्यवस्थापक "बच्चों के रिकॉर्ड" से करती हैं।</p>');

    el('tcAdd').onclick = function () { teacherForm(null); };
    Array.prototype.forEach.call(document.querySelectorAll('[data-tedit]'), function (n) {
      n.onclick = function () {
        var t = null;
        (A.data.teachers || []).forEach(function (x) { if (x.id === n.getAttribute('data-tedit')) t = x; });
        if (t) teacherForm(t);
      };
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-tdel]'), function (n) {
      n.onclick = function () {
        var id = n.getAttribute('data-tdel');
        A.openModal('<h3>शिक्षक प्रोफ़ाइल हटाएँ?</h3>' +
          '<p class="muted">शिक्षक लॉगिन बंद हो जाएगा। बच्चों के रिकॉर्ड बने रहेंगे।</p>' +
          '<div class="modal-actions">' +
            '<button class="btn btn-ghost" id="tdCancel">रद्द करें</button>' +
            '<button class="btn btn-danger" id="tdOk">हाँ, हटाएँ</button>' +
          '</div>');
        el('tdCancel').onclick = A.closeModal;
        el('tdOk').onclick = function () {
          A.data.teachers = (A.data.teachers || []).filter(function (x) { return x.id !== id; });
          A.data.profiles.forEach(function (p) { if (p.teacherId === id) p.teacherId = null; });
          A.saveTeachers().then(function () { return A.saveProfiles(); }).then(function () {
            A.closeModal();
            A.toast('शिक्षक प्रोफ़ाइल हटा दी गई।');
            renderTeachersBody();
          });
        };
      };
    });
  }

  function teacherForm(t) {
    var A = global.App;
    var isNew = !t;
    t = t || { name: '', qualification: '', subjects: '', contact: '', username: '', active: true, photo: null };
    var photoData = t.photo || null;

    A.openModal(
      '<h3>' + (isNew ? 'नया शिक्षक बनाएँ' : 'शिक्षक प्रोफ़ाइल बदलें') + '</h3>' +
      '<label class="field-label">शिक्षक का नाम <span class="req">*</span></label>' +
      '<input class="field" id="tfName" value="' + esc(t.name) + '" placeholder="जैसे: श्रीमती रीता शर्मा">' +
      '<label class="field-label">योग्यता (Qualification)</label>' +
      '<input class="field" id="tfQual" value="' + esc(t.qualification || '') + '" placeholder="जैसे: B.Ed., M.A.">' +
      '<label class="field-label">विषय / पढ़ाने का क्षेत्र</label>' +
      '<input class="field" id="tfSubjects" value="' + esc(t.subjects || '') + '" placeholder="जैसे: कंप्यूटर, गणित">' +
      '<label class="field-label">संपर्क (Contact)</label>' +
      '<input class="field" id="tfContact" value="' + esc(t.contact || '') + '" placeholder="फ़ोन / ईमेल">' +
      '<label class="field-label">उपयोगकर्ता नाम (Username) <span class="req">*</span></label>' +
      '<input class="field" id="tfUser" value="' + esc(t.username || '') + '" placeholder="जैसे: rsharma">' +
      '<label class="field-label">' + (isNew ? 'पासवर्ड' : 'नया पासवर्ड (खाली छोड़ें तो नहीं बदलेगा)') + ' <span class="req">*</span></label>' +
      '<input class="field" type="password" id="tfPw" placeholder="कम से कम 4 अक्षर">' +
      '<label class="field-label">फ़ोटो (वैकल्पिक)</label>' +
      '<div class="photo-actions">' +
        '<input type="file" id="tfFile" accept="image/*" class="hidden-input">' +
        '<button class="btn btn-outline" id="tfUpload">' + IC('camera') + ' फ़ोटो चुनें</button>' +
        '<button class="btn btn-ghost" id="tfClear">फ़ोटो हटाएँ</button>' +
      '</div>' +
      '<label class="check-row"><input type="checkbox" id="tfActive"' + (t.active !== false ? ' checked' : '') + '>' +
        '<span>सक्रिय (लॉगिन की अनुमति)</span></label>' +
      '<div class="modal-actions">' +
        '<button class="btn btn-ghost" id="tfCancel">रद्द करें</button>' +
        '<button class="btn btn-primary" id="tfSave">सहेजें</button>' +
      '</div>');

    el('tfUpload').onclick = function () { el('tfFile').click(); };
    el('tfFile').onchange = function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      resize(f, 240).then(function (url) {
        photoData = url;
        A.toast('फ़ोटो तैयार है — सहेजें दबाएँ।');
      });
    };
    el('tfClear').onclick = function () {
      photoData = null;
      A.toast('फ़ोटो हटा दी जाएगी — सहेजें दबाएँ।');
    };
    el('tfCancel').onclick = A.closeModal;
    el('tfSave').onclick = function () {
      var name = el('tfName').value.trim();
      var username = el('tfUser').value.trim().toLowerCase();
      var pw = el('tfPw').value;
      if (name.length < 2) return A.toast('शिक्षक का नाम लिखें।', 'err');
      if (!/^[a-z0-9._]{3,20}$/.test(username)) return A.toast('उपयोगकर्ता नाम 3-20 अक्षरों का रखें (a-z, 0-9, . _)।', 'err');
      var clash = (A.data.teachers || []).some(function (x) {
        return x.username.toLowerCase() === username && (!t || x.id !== t.id);
      }) || (A.data.admins || []).some(function (x) {
        return x.username && x.username.toLowerCase() === username;
      });
      if (clash) return A.toast('यह उपयोगकर्ता नाम पहले से है।', 'err');
      if ((isNew || pw) && pw.length < 4) return A.toast('पासवर्ड कम से कम 4 अक्षर का रखें।', 'err');

      if (isNew) {
        var salt = global.UjHash.makeSalt();
        A.data.teachers = A.data.teachers || [];
        A.data.teachers.push({
          id: 't' + Date.now().toString(36),
          name: name,
          qualification: el('tfQual').value.trim(),
          subjects: el('tfSubjects').value.trim(),
          contact: el('tfContact').value.trim(),
          username: username,
          salt: salt,
          passwordHash: global.UjHash.hashPassword(pw, salt),
          photo: photoData,
          active: el('tfActive').checked,
          createdAt: Date.now()
        });
      } else {
        t.name = name;
        t.qualification = el('tfQual').value.trim();
        t.subjects = el('tfSubjects').value.trim();
        t.contact = el('tfContact').value.trim();
        t.username = username;
        t.photo = photoData;
        t.active = el('tfActive').checked;
        if (pw) {
          var s2 = global.UjHash.makeSalt();
          t.salt = s2;
          t.passwordHash = global.UjHash.hashPassword(pw, s2);
        }
      }
      A.saveTeachers().then(function () {
        A.closeModal();
        A.toast('शिक्षक प्रोफ़ाइल सहेज दी गई।');
        renderTeachersBody();
      });
    };
  }

  /* शिक्षक कौशल पैनल — स्थिति दर्ज (INTRODUCED/PRACTISED/COMPLETED) + सत्यापन */
  function skillPanelModal(child, teacher, refresh) {
    var A = global.App;
    var S = global.Skills;
    var assigned = !child.teacherId || child.teacherId === teacher.id;
    var centreMismatch = !!(teacher.centreId && child.centreId && teacher.centreId !== child.centreId);

    function rows() {
      return S.REGISTRY.filter(function (sk) { return sk.active; }).map(function (sk) {
        var rec = S.skillRecord(child, sk.id);
        var hi = S.STATUS_HI[rec.status] || rec.status;
        var canVerify = rec.status === 'COMPLETED' && assigned && !centreMismatch;
        return '<div class="skill-row">' +
          '<div class="grow"><strong>' + esc(sk.name) + '</strong> <span class="small muted">' + esc(sk.id) + '</span>' +
          '<br><span class="small muted">' + esc(sk.moduleId) + (sk.mandatory ? ' · अनिवार्य' : ' · वैकल्पिक') + '</span>' +
          '<br><span class="skill-status st-' + rec.status + '">' + hi + '</span>' +
          (rec.requiresVerification && rec.status !== 'VERIFIED' ? ' <span class="chip off tiny">सत्यापन बाकी</span>' : '') +
          (rec.sessionRef ? ' <span class="chip id-pending tiny">' + esc(rec.sessionRef) + '</span>' : '') +
          '</div>' +
          '<div class="row-actions tight">' +
            (rec.status === 'NOT_STARTED' ? '<button class="btn btn-outline small-btn" data-sk="' + sk.id + '" data-to="INTRODUCED">परिचित</button>' : '') +
            ((rec.status === 'NOT_STARTED' || rec.status === 'INTRODUCED') ? '<button class="btn btn-outline small-btn" data-sk="' + sk.id + '" data-to="PRACTISED">अभ्यास</button>' : '') +
            (rec.status !== 'COMPLETED' && rec.status !== 'VERIFIED' ? '<button class="btn btn-green small-btn" data-sk="' + sk.id + '" data-to="COMPLETED">पूर्ण</button>' : '') +
            (canVerify ? '<button class="btn btn-primary small-btn" data-sk="' + sk.id + '" data-to="VERIFIED">सत्यापित करें</button>' : '') +
            (rec.status === 'VERIFIED' ? '<span class="chip on">सत्यापित ✓</span>' : '') +
          '</div>' +
        '</div>';
      }).join('');
    }

    A.openModal(
      '<h3>कौशल स्थिति — ' + esc(child.name) + '</h3>' +
      '<p class="muted small">छात्र ID: ' + esc(child.studentId || '—') + ' · शिक्षक: ' + esc(teacher.name) + '</p>' +
      (assigned && !centreMismatch ? '' :
        '<p class="note">⚠️ ' + (centreMismatch ? 'यह बच्चा दूसरे केंद्र का है — सत्यापन अनुमत नहीं।' : 'यह बच्चा आपको असाइन नहीं है — सत्यापन अनुमत नहीं।') + '</p>') +
      '<label class="field-label">सत्र (Session) — वैकल्पिक लिंक <span class="small muted">(सीखने का रिकॉर्ड किस सत्र में हुआ)</span></label>' +
      '<select class="field" id="skSession">' +
        '<option value=\"\">— कोई सत्र नहीं —</option>' +
        (A.data.classSessions || []).filter(function (s) {
          return s.status === 'CONDUCTED' && global.Attendance.childEligible(child, s);
        }).sort(function (x, y) { return x.date < y.date ? 1 : -1; }).map(function (s) {
          return '<option value=\"' + esc(s.sessionId) + '\">' + esc(s.sessionId + ' · ' + s.date + ' · ' + (s.topic || '')) + '</option>';
        }).join('') +
      '</select>' +
      '<label class="field-label">शिक्षक टिप्पणी / अवलोकन</label>' +
      '<input class="field" id="skObs" placeholder="जैसे: माउस अभ्यास स्वयं किया">' +
      '<div class="skill-list">' + rows() + '</div>' +
      '<p class="note small">नियम: VERIFIED केवल COMPLETED कौशल पर — और केवल बच्चे को असाइन किए शिक्षक द्वारा। ' +
        'हर बदलाव इतिहास में दर्ज होता है (पुराना इतिहास मिटता नहीं)। ' +
        'उपस्थिति से कौशल स्वतः अद्यतन नहीं होते — प्रगति हमेशा शिक्षक द्वारा दर्ज की जाती है।</p>' +
      '<div class="modal-actions">' +
        '<button class="btn btn-primary" id="skClose">बंद करें</button>' +
      '</div>');

    el('skClose').onclick = function () {
      A.closeModal();
      if (refresh) refresh();
    };
    Array.prototype.forEach.call(document.querySelectorAll('[data-sk]'), function (n) {
      n.onclick = function () {
        var skillId = n.getAttribute('data-sk');
        var to = n.getAttribute('data-to');
        var obs = el('skObs').value.trim();
        var sessRef = el('skSession') ? el('skSession').value : '';
        var r = S.setSkillStatus(child, skillId, to, {
          role: 'Teacher',
          id: teacher.id,
          name: teacher.name,
          assigned: assigned,
          centreMismatch: centreMismatch,
          centreId: teacher.centreId || (A.data.settings && A.data.settings.labName) || '',
          sessionRef: sessRef,
          observation: obs
        });
        if (!r.ok) {
          A.toast(r.reason, 'err');
          return;
        }
        S.pushAudit(A.data, {
          action: to === 'VERIFIED' ? 'skill_verified' : 'skill_status_change',
          studentId: child.studentId || child.id,
          moduleId: (S.skillById(skillId) || {}).moduleId,
          skillId: skillId,
          actorId: teacher.id,
          actorRole: 'Teacher',
          prevStatus: r.prev,
          newStatus: r.now,
          sessionId: sessRef,
          observation: obs
        });
        A.saveProfiles().then(function () { return A.saveAuditLog(); }).then(function () {
          A.toast('कौशल स्थिति दर्ज: ' + (S.STATUS_HI[to] || to));
          A.openModalClose ? null : null;
          skillPanelModal(child, teacher, refresh);
        });
      };
    });
  }

  /* ============ प्रमाणपत्र शासन (Governance) — स्थिति गणना ============ */
  function governanceRow(p, mod) {
    var A = global.App;
    var S = global.Skills;
    var elig = A.checkEligibility ? null : null;
    var evalRes = S.evaluateEligibility({
      profile: p, moduleId: mod.id, settings: A.data.settings, teachers: A.data.teachers || []
    });
    var d = evalRes.detail;
    var cert = null;
    (A.data.certificates || []).forEach(function (c) {
      if (c.childId === p.id && c.moduleId === mod.id && c.status !== 'superseded') cert = c;
    });
    var status, statusLabel;
    if (cert) {
      status = 'ISSUED'; statusLabel = 'जारी (ISSUED)';
    } else if (evalRes.eligible) {
      status = 'ELIGIBLE'; statusLabel = 'पात्र (ELIGIBLE)';
    } else if ((A.data.settings && A.data.settings.requireApprovalForCertificate) && (p.identity && p.identity.status) !== 'approved') {
      status = 'PENDING_IDENTITY_APPROVAL'; statusLabel = 'पहचान स्वीकृति बाकी';
    } else if (d.unverifiedSkills.length) {
      status = 'PENDING_VERIFICATION'; statusLabel = 'सत्यापन बाकी';
    } else if (d.incompleteSkills.length) {
      var anyProgress = p.skills && Object.keys(p.skills).some(function (k) {
        return p.skills[k] && p.skills[k].status !== 'NOT_STARTED';
      });
      status = anyProgress ? 'IN_PROGRESS' : 'NOT_STARTED';
      statusLabel = anyProgress ? 'प्रगति में (IN_PROGRESS)' : 'शुरू नहीं (NOT_STARTED)';
    } else {
      status = 'BLOCKED'; statusLabel = 'अवरुद्ध (BLOCKED)';
    }
    return {
      evalRes: evalRes, cert: cert, status: status, statusLabel: statusLabel,
      mandatoryTotal: d.mandatoryTotal, verifiedCount: d.verifiedCount,
      incomplete: d.incompleteSkills, unverified: d.unverifiedSkills
    };
  }

  function renderGovernanceSection(profiles) {
    var A = global.App;
    var rows = [];
    profiles.forEach(function (p) {
      C.modules.forEach(function (mod) {
        var g = governanceRow(p, mod);
        rows.push('<tr>' +
          '<td><strong>' + esc(p.studentId || '—') + '</strong></td>' +
          '<td>' + esc(p.name) + '</td>' +
          '<td>' + esc((A.data.settings && A.data.settings.labName) || 'यह केंद्र') + '</td>' +
          '<td>' + esc(mod.title) + '</td>' +
          '<td>' + g.mandatoryTotal + '</td>' +
          '<td>' + g.verifiedCount + '</td>' +
          '<td>' + (g.incomplete.length ? '<span class="chip off">' + esc(g.incomplete.join(', ')) + '</span>' : '—') + '</td>' +
          '<td>' + (g.unverified.length ? '<span class="chip off">' + esc(g.unverified.join(', ')) + '</span>' : '—') + '</td>' +
          '<td>' + esc(A.identityStatus(p).label) + '</td>' +
          '<td><span class="chip ' + (g.status === 'ELIGIBLE' || g.status === 'ISSUED' ? 'on' : 'off') + '">' + esc(g.statusLabel) + '</span></td>' +
          '<td><span class="small">' + esc(g.evalRes.reasons.join('; ') || '—') + '</span></td>' +
          '<td>' + (g.cert ? esc(g.cert.certId) + ' <span class="small muted">' + esc(g.cert.status) + '</span>' : '—') + '</td>' +
          '<td>' + (g.cert
            ? '<button class="btn btn-outline small-btn" data-reissue="' + esc(g.cert.certId) + '">पुनः-जारी</button>'
            : '') + '</td>' +
        '</tr>');
      });
    });
    return '<h3 class="section-title">प्रमाणपत्र शासन दृश्य (Certification Governance View)</h3>' +
      '<div class="card table-card"><table class="records"><thead><tr>' +
      '<th>छात्र ID</th><th>बच्चा</th><th>केंद्र</th><th>मॉड्यूल</th><th>अनिवार्य</th><th>सत्यापित</th>' +
      '<th>अपूर्ण कौशल</th><th>असत्यापित</th><th>पहचान</th><th>पात्रता स्थिति</th><th>कारण</th><th>प्रमाणपत्र</th><th class="action-col">कार्य</th>' +
      '</tr></thead><tbody>' + (rows.join('') || '<tr><td colspan="13">कोई रिकॉर्ड नहीं</td></tr>') + '</tbody></table>' +
      '<p class="small muted">यह दृश्य केवल समीक्षा के लिए है — पात्रता केंद्रीय इंजन तय करता है। ' +
      'स्थितियाँ: NOT_STARTED · IN_PROGRESS · PENDING_VERIFICATION · PENDING_IDENTITY_APPROVAL · ELIGIBLE · ISSUED · BLOCKED</p></div>';
  }

  function renderSkillRegistrySection() {
    var S = global.Skills;
    var cfg = global.App.data.skillConfig || {};
    var rows = S.REGISTRY.map(function (sk) {
      var c = cfg[sk.id] || {};
      var name = c.name || sk.name;
      var mandatory = (typeof c.mandatory === 'boolean') ? c.mandatory : sk.mandatory;
      var active = (typeof c.active === 'boolean') ? c.active : sk.active;
      return '<tr>' +
        '<td><strong>' + esc(sk.id) + '</strong><br><span class="small muted">स्थायी</span></td>' +
        '<td><input class="field" value="' + esc(name) + '" data-sname="' + esc(sk.id) + '"></td>' +
        '<td>' + esc(sk.moduleId) + '</td>' +
        '<td><span class="small">' + esc(c.objective || sk.objective) + '</span></td>' +
        '<td><select class="field" data-smand="' + esc(sk.id) + '">' +
          '<option value="yes"' + (mandatory ? ' selected' : '') + '>अनिवार्य</option>' +
          '<option value="no"' + (!mandatory ? ' selected' : '') + '>वैकल्पिक</option>' +
        '</select></td>' +
        '<td><select class="field" data-sactive="' + esc(sk.id) + '">' +
          '<option value="yes"' + (active ? ' selected' : '') + '>सक्रिय</option>' +
          '<option value="no"' + (!active ? ' selected' : '') + '>निष्क्रिय</option>' +
        '</select></td>' +
        '<td class="small muted">' + esc(sk.activityIds.join(', ')) + '</td>' +
      '</tr>';
    }).join('');
    return '<h3 class="section-title">कौशल रजिस्टर (Skill Registry — कॉन्फ़िगरेशन)</h3>' +
      '<div class="card table-card"><table class="records"><thead><tr>' +
      '<th>Skill ID (स्थायी)</th><th>नाम</th><th>मॉड्यूल</th><th>उद्देश्य</th><th>अनिवार्यता</th><th>स्थिति</th><th>गतिविधि मैपिंग</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table>' +
      '<p class="small muted">Skill IDs स्थायी हैं — नाम/उद्देश्य/अनिवार्यता बदल सकते हैं, IDs कभी नहीं। ' +
      'पाठ्यक्रम यहाँ से समायोजित करें।</p>' +
      '<div class="row-actions tight"><button class="btn btn-primary" id="skillCfgSave">कौशल सेटिंग सहेजें</button></div></div>';
  }

  /* ============ प्रगति अवलोकन (Centre Admin / Master) ============ */
  function renderProgressOverview() {
    var A = global.App;
    var S = global.Skills;

    /* फ़िल्टर */
    var fClass = (A.state.progressFilter && A.state.progressFilter.className) || '';
    var fTeacher = (A.state.progressFilter && A.state.progressFilter.teacherId) || '';

    var rows = [];
    var pendingList = [];
    A.data.profiles.forEach(function (p) {
      if (fClass && String(p.className) !== fClass) return;
      if (fTeacher && (p.teacherId || '') !== fTeacher) return;
      var tName = '';
      (A.data.teachers || []).forEach(function (t) { if (t.id === p.teacherId) tName = t.name; });
      var mods = C.modules.map(function (m) {
        var i = A.moduleStatusInfo(p, m);
        return { m: m, i: i };
      });
      var awaitingCount = 0;
      mods.forEach(function (x) { awaitingCount += x.i.awaiting; });
      if (awaitingCount > 0) {
        pendingList.push({ name: p.name, sid: p.studentId, count: awaitingCount });
      }
      rows.push('<tr>' +
        '<td><strong>' + esc(p.studentId || '—') + '</strong></td>' +
        '<td>' + esc(p.name) + '</td>' +
        '<td>' + esc(A.classLabel(p.className) || '—') + '</td>' +
        '<td>' + esc(tName || '—') + '</td>' +
        mods.map(function (x) {
          return '<td><div class="progress tall"><div class="progress-fill" style="width:' + x.i.pct + '%;background:' + x.m.color + '"></div></div>' +
            '<span class="tiny muted">' + x.i.verified + '/' + x.i.total + '</span></td>';
        }).join('') +
        '<td>' + (awaitingCount ? '<span class="chip id-pending">' + awaitingCount + ' सत्यापन बाकी</span>' : '—') + '</td>' +
        '<td><span class="small">' + mods.map(function (x) { return esc(x.m.title.split(' ')[0]) + ': ' + esc(x.i.label.split('·')[0].trim()); }).join('<br>') + '</span></td>' +
      '</tr>');
    });

    var certs = (A.data.certificates || []);
    var crossCentre = '';
    if (A.state.masterLoggedIn && (A.data.labs || []).length) {
      crossCentre = '<h3 class="section-title">अन्य केंद्रों की प्रगति (Cross-centre Overview)</h3>' +
        '<div class="card table-card"><table class="records"><thead><tr><th>केंद्र</th><th>बच्चे</th><th>कौशल रिकॉर्ड</th><th>सत्यापित</th><th>सत्यापन बाकी</th><th>प्रमाणपत्र</th></tr></thead><tbody>' +
        (A.data.labs || []).map(function (lab) {
          var sk = 0, ver = 0, cer = 0;
          (lab.profiles || []).forEach(function (p) {
            Object.keys(p.skills || {}).forEach(function (k) {
              sk++;
              if (p.skills[k].status === 'VERIFIED') ver++;
            });
            cer += (lab.certificatesCount || 0);
          });
          return '<tr><td><strong>' + esc(lab.name) + '</strong></td><td>' + (lab.profiles || []).length + '</td>' +
            '<td>' + sk + '</td><td>' + ver + '</td><td>' + (sk - ver) + '</td><td>' + cer + '</td></tr>';
        }).join('') + '</tbody></table>' +
        '<p class="small muted">केंद्र-वार विस्तृत डेटा "लैब डेटा" टैब से अपलोड/देखें।</p></div>';
    }

    adminShell('प्रगति अवलोकन (Learning Progress Overview)',
      '<div class="card">' +
        '<h3>' + IC('hand') + ' फ़िल्टर</h3>' +
        '<div class="toolbar">' +
          '<select class="field" id="pfClass" style="max-width:200px">' +
            '<option value="">सभी कक्षाएँ</option>' +
            A.classList().map(function (c) {
              return '<option value="' + c + '"' + (fClass === c ? ' selected' : '') + '>' + A.classLabel(c) + '</option>';
            }).join('') +
          '</select>' +
          '<select class="field" id="pfTeacher" style="max-width:240px">' +
            '<option value="">सभी शिक्षक</option>' +
            (A.data.teachers || []).map(function (t) {
              return '<option value="' + esc(t.id) + '"' + (fTeacher === t.id ? ' selected' : '') + '>' + esc(t.name) + '</option>';
            }).join('') +
          '</select>' +
          '<button class="btn btn-primary" id="pfApply">लागू करें</button>' +
        '</div>' +
      '</div>' +

      '<h3 class="section-title">बच्चों की प्रगति (Student-wise, Module-wise)</h3>' +
      '<div class="card table-card"><table class="records"><thead><tr>' +
      '<th>छात्र ID</th><th>नाम</th><th>कक्षा</th><th>शिक्षक</th>' +
      C.modules.map(function (m) { return '<th>' + esc(m.title.split(' ')[0]) + '</th>'; }).join('') +
      '<th>लंबित</th><th>पात्रता स्थिति</th></tr></thead><tbody>' +
      (rows.join('') || '<tr><td colspan="8">कोई रिकॉर्ड नहीं</td></tr>') +
      '</tbody></table></div>' +

      '<h3 class="section-title">कौशल सत्यापन बाकी (Pending Verification)</h3>' +
      '<div class="card">' +
        (pendingList.length
          ? '<ul class="point-list">' + pendingList.map(function (x) {
              return '<li><span class="tick">' + IC('clock') + '</span><div><strong>' + esc(x.name) + '</strong> (' + esc(x.sid) + ') — ' + x.count + ' कौशल सत्यापन बाकी</div></li>';
            }).join('') + '</ul>'
          : '<p class="muted">कोई लंबित सत्यापन नहीं।</p>') +
      '</div>' +

      '<h3 class="section-title">जारी प्रमाणपत्र (Certificate Overview)</h3>' +
      '<div class="card table-card"><table class="records"><thead><tr><th>प्रमाणपत्र ID</th><th>बच्चा</th><th>मॉड्यूल</th><th>जारी तिथि</th><th>स्थिति</th></tr></thead><tbody>' +
      (certs.length ? certs.map(function (c) {
        return '<tr><td><strong>' + esc(c.certId) + '</strong></td><td>' + esc(c.childName) + '</td>' +
          '<td>' + esc(c.moduleName || c.moduleCode) + '</td><td>' + esc(A.formatDate(c.issueDate)) + '</td>' +
          '<td><span class="chip on">' + esc(c.status || 'issued') + '</span></td></tr>';
      }).join('') : '<tr><td colspan="5">कोई प्रमाणपत्र जारी नहीं</td></tr>') +
      '</tbody></table></div>' +

      crossCentre);

    el('pfApply').onclick = function () {
      A.state.progressFilter = { className: el('pfClass').value, teacherId: el('pfTeacher').value };
      renderProgressOverview();
    };
  }

  /* ============ उपस्थिति और केंद्र रिपोर्टिंग (Sections 12–15) ============ */
  function renderAttendanceReports() {
    var A = global.App;
    var Att = global.Attendance;
    var f = A.state.attReportFilter || {};
    var store = { classSessions: A.data.classSessions, attendance: A.data.attendance, profiles: A.data.profiles };

    function filteredSessions() {
      return (A.data.classSessions || []).filter(function (s) {
        if (f.from && s.date < f.from) return false;
        if (f.to && s.date > f.to) return false;
        if (f.teacherId && s.teacherId !== f.teacherId) return false;
        if (f.className && s.className !== f.className) return false;
        if (f.moduleId && s.moduleId !== f.moduleId) return false;
        return true;
      });
    }

    /* सत्र तालिका */
    var sessions = filteredSessions().sort(function (x, y) { return x.date < y.date ? 1 : -1; });
    var sessionRows = sessions.map(function (s) {
      var recs = (A.data.attendance || []).filter(function (r) { return r.sessionId === s.sessionId; });
      var elig = Att.eligibleChildren(store, s).length;
      var tName = '';
      (A.data.teachers || []).forEach(function (t) { if (t.id === s.teacherId) tName = t.name; });
      var mod = C.moduleById(s.moduleId);
      var complete = recs.length >= elig && elig > 0;
      return '<tr>' +
        '<td><strong>' + esc(s.sessionId) + '</strong></td>' +
        '<td>' + esc(s.date) + '</td>' +
        '<td>' + esc(mod ? mod.title : s.moduleId || '—') + '</td>' +
        '<td>' + esc(s.topic || '—') + '</td>' +
        '<td>' + esc(tName || '—') + '</td>' +
        '<td>' + esc(s.className || '—') + '</td>' +
        '<td><span class="chip ' + (s.status === 'CONDUCTED' ? 'on' : (s.status === 'CANCELLED' ? 'off' : 'id-pending')) + '">' + esc(s.status) + '</span></td>' +
        '<td>' + recs.length + '/' + elig + (complete ? ' ✓' : ' <span class="chip off tiny">अधूरा</span>') + '</td>' +
        '<td class="row-actions tight action-col"><button class="btn btn-outline small-btn" data-areg="' + esc(s.sessionId) + '">रजिस्टर</button></td>' +
      '</tr>';
    }).join('');

    /* बच्चा-वार उपस्थिति */
    var childRows = (A.data.profiles || []).filter(function (p) {
      if (f.studentId && (p.studentId || p.id) !== f.studentId) return false;
      return true;
    }).map(function (p) {
      var sum = Att.attendanceSummary(p, store, { from: f.from, to: f.to, moduleId: f.moduleId });
      var fu = Att.followUpFor(p, store, { from: f.from, to: f.to });
      return '<tr>' +
        '<td><strong>' + esc(p.studentId || '—') + '</strong></td>' +
        '<td>' + esc(p.name) + '</td>' +
        '<td>' + esc(A.classLabel(p.className) || '—') + '</td>' +
        '<td>' + sum.present + '</td><td>' + sum.absent + '</td><td>' + sum.excused + '</td>' +
        '<td><strong>' + esc(Att.formatPercent(sum)) + '</strong></td>' +
        '<td>' + (fu.required ? '<span class="chip off">FOLLOW-UP (' + fu.count + ')</span>' : '—') + '</td>' +
      '</tr>';
    }).join('');

    /* शिक्षक-वार सारांश */
    var teacherRows = (A.data.teachers || []).map(function (t) {
      var ts = Att.teacherSummary({ classSessions: A.data.classSessions, attendance: A.data.attendance }, t.id, { from: f.from, to: f.to });
      var verified = 0, recorded = 0;
      (A.data.profiles || []).forEach(function (p) {
        Object.keys(p.skills || {}).forEach(function (k) {
          var r = p.skills[k];
          (r.history || []).forEach(function (h) {
            if (h.actorId === t.id) {
              recorded++;
              if (h.to === 'VERIFIED') verified++;
            }
          });
        });
      });
      return '<tr><td><strong>' + esc(t.name) + '</strong></td><td>' + ts.scheduled + '</td><td>' + ts.conducted + '</td>' +
        '<td>' + ts.cancelled + '</td><td>' + ts.registersDone + '</td><td>' + ts.registersPending + '</td>' +
        '<td>' + ts.present + '/' + ts.absent + '/' + ts.excused + '</td><td>' + recorded + '</td><td>' + verified + '</td></tr>';
    }).join('');

    /* साप्ताहिक / मासिक रिपोर्ट */
    var period = f.period || 'week';
    var range = period === 'week'
      ? (f.weekDate ? Att.weekRange(f.weekDate) : Att.weekRange(Att.ymd(new Date())))
      : Att.monthRange(f.month || Att.ymd(new Date()).slice(0, 7));
    var rep = Att.periodReport(store, { from: range.from, to: range.to, teacherId: f.teacherId, className: f.className, moduleId: f.moduleId });

    var incomplete = sessions.filter(function (s) {
      if (s.status !== 'CONDUCTED') return false;
      var recs = (A.data.attendance || []).filter(function (r) { return r.sessionId === s.sessionId; });
      return recs.length < Att.eligibleChildren(store, s).length;
    }).map(function (s) {
      return '<li><span class="tick">' + IC('warning') + '</span>' + esc(s.sessionId) + ' — ' + esc(s.date) + '</li>';
    }).join('');

    var corrections = [];
    (A.data.attendance || []).forEach(function (a) {
      (a.corrections || []).forEach(function (c) {
        corrections.push('<li><span class="tick">' + IC('edit') + '</span><div>' + esc(a.attendanceId) + ' (' + esc(a.studentId) + ') — ' +
          esc(c.from) + ' → ' + esc(c.to) + ' · ' + esc(c.by) + ' · ' + esc(A.formatDate(c.at)) +
          (c.reason ? ' · ' + esc(c.reason) : '') + '</div></li>');
      });
    });

    var followAll = (A.data.profiles || []).map(function (p) {
      var fu = Att.followUpFor(p, store, { from: f.from, to: f.to });
      return fu.required ? '<li><span class="tick">' + IC('warning') + '</span><strong>' + esc(p.name) + '</strong> (' + esc(p.studentId) + ') — ' + fu.count + ' बार अनुपस्थित</li>' : '';
    }).join('');

    /* मास्टर: क्रॉस-सेंटर */
    var crossCentre = '';
    if (A.state.masterLoggedIn && (A.data.labs || []).length) {
      crossCentre = '<h3 class="section-title">अन्य केंद्रों की उपस्थिति (Cross-centre)</h3>' +
        '<div class="card table-card"><table class="records"><thead><tr><th>केंद्र</th><th>बच्चे</th><th>सत्र</th><th>उपस्थिति रिकॉर्ड</th></tr></thead><tbody>' +
        (A.data.labs || []).map(function (lab) {
          return '<tr><td><strong>' + esc(lab.name) + '</strong></td><td>' + (lab.profiles || []).length + '</td>' +
            '<td>' + ((lab.classSessions || []).length) + '</td><td>' + ((lab.attendance || []).length) + '</td></tr>';
        }).join('') + '</tbody></table>' +
        '<p class="small muted">विस्तृत केंद्र डेटा उसी केंद्र से बैकअप अपलोड करके देखें।</p></div>';
    }

    adminShell('उपस्थिति और केंद्र रिपोर्टिंग (Attendance & Reports)',
      '<div class="card">' +
        '<h3>' + IC('hand') + ' फ़िल्टर</h3>' +
        '<div class="toolbar">' +
          '<input class="field" type="date" id="arFrom" value="' + esc(f.from || '') + '" style="max-width:160px">' +
          '<input class="field" type="date" id="arTo" value="' + esc(f.to || '') + '" style="max-width:160px">' +
          '<select class="field" id="arTeacher" style="max-width:190px"><option value="">सभी शिक्षक</option>' +
            (A.data.teachers || []).map(function (t) { return '<option value="' + esc(t.id) + '"' + (f.teacherId === t.id ? ' selected' : '') + '>' + esc(t.name) + '</option>'; }).join('') +
          '</select>' +
          '<select class="field" id="arClass" style="max-width:150px"><option value="">सभी कक्षाएँ</option>' +
            A.classList().map(function (c) { return '<option value="' + c + '"' + (f.className === c ? ' selected' : '') + '>' + A.classLabel(c) + '</option>'; }).join('') +
          '</select>' +
          '<select class="field" id="arModule" style="max-width:190px"><option value="">सभी मॉड्यूल</option>' +
            C.modules.map(function (m) { return '<option value="' + m.id + '"' + (f.moduleId === m.id ? ' selected' : '') + '>' + esc(m.title) + '</option>'; }).join('') +
          '</select>' +
          '<select class="field" id="arChild" style="max-width:170px"><option value="">सभी बच्चे</option>' +
            (A.data.profiles || []).map(function (p) { return '<option value="' + esc(p.studentId || p.id) + '"' + (f.studentId === (p.studentId || p.id) ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') +
          '</select>' +
          '<button class="btn btn-primary" id="arApply">लागू करें</button>' +
        '</div>' +
      '</div>' +

      '<h3 class="section-title">सत्र (Sessions) और उपस्थिति रजिस्टर</h3>' +
      '<div class="card table-card"><table class="records"><thead><tr><th>सत्र ID</th><th>तिथि</th><th>मॉड्यूल</th><th>विषय</th><th>शिक्षक</th><th>समूह</th><th>स्थिति</th><th>उपस्थिति</th><th class="action-col">कार्य</th></tr></thead><tbody>' +
      (sessionRows || '<tr><td colspan="9">कोई सत्र नहीं</td></tr>') + '</tbody></table></div>' +

      '<h3 class="section-title">अधूरे उपस्थिति रजिस्टर (Incomplete)</h3>' +
      '<div class="card">' + (incomplete ? '<ul class="point-list">' + incomplete + '</ul>' : '<p class="muted">सभी रजिस्टर पूरे हैं।</p>') + '</div>' +

      '<h3 class="section-title">उपस्थिति सुधार इतिहास (Corrections)</h3>' +
      '<div class="card">' + (corrections.length ? '<ul class="point-list compact">' + corrections.join('') + '</ul>' : '<p class="muted">कोई सुधार दर्ज नहीं।</p>') + '</div>' +

      '<h3 class="section-title">बच्चा-वार उपस्थिति (Child-wise)</h3>' +
      '<div class="card table-card"><table class="records"><thead><tr><th>छात्र ID</th><th>नाम</th><th>कक्षा</th><th>उपस्थित</th><th>अनुपस्थित</th><th>स्वीकृत</th><th>प्रतिशत</th><th>अनुवर्ती</th></tr></thead><tbody>' +
      (childRows || '<tr><td colspan="8">कोई रिकॉर्ड नहीं</td></tr>') + '</tbody></table></div>' +

      '<h3 class="section-title">शिक्षक-वार सत्र सारांश (Teacher-wise)</h3>' +
      '<div class="card table-card"><table class="records"><thead><tr><th>शिक्षक</th><th>निर्धारित</th><th>आयोजित</th><th>रद्द</th><th>रजिस्टर पूरे</th><th>रजिस्टर बाकी</th><th>उप/अनु/स्वी</th><th>सीखने रिकॉर्ड</th><th>सत्यापित</th></tr></thead><tbody>' +
      (teacherRows || '<tr><td colspan="9">कोई शिक्षक नहीं</td></tr>') + '</tbody></table>' +
      '<p class="small muted">यह सारांश रैंकिंग हेतु नहीं — केवल उत्तरदायित्व देखने के लिए।</p></div>' +

      '<h3 class="section-title">' + (period === 'week' ? 'साप्ताहिक रिपोर्ट (सोम–रवि)' : 'मासिक रिपोर्ट') + '</h3>' +
      '<div class="card">' +
        '<div class="toolbar">' +
          '<select class="field" id="arPeriod" style="max-width:170px"><option value="week"' + (period === 'week' ? ' selected' : '') + '>साप्ताहिक</option><option value="month"' + (period === 'month' ? ' selected' : '') + '>मासिक</option></select>' +
          (period === 'week'
            ? '<input class="field" type="date" id="arWeekDate" value="' + esc(f.weekDate || Att.ymd(new Date())) + '" style="max-width:170px">'
            : '<input class="field" type="month" id="arMonth" value="' + esc(f.month || Att.ymd(new Date()).slice(0, 7)) + '" style="max-width:190px">') +
          '<button class="btn btn-primary" id="arPeriodApply">रिपोर्ट देखें</button>' +
          '<button class="btn btn-green" id="arCsv">' + IC('download') + ' CSV</button>' +
          '<button class="btn btn-outline" id="arPrint">' + IC('save') + ' प्रिंट / PDF</button>' +
        '</div>' +
        '<p class="muted">अवधि: <strong>' + esc(rep.from) + ' से ' + esc(rep.to) + '</strong></p>' +
        '<div class="stat-grid">' +
          '<div class="stat-card"><div class="stat-num">' + rep.scheduled + '</div><div class="stat-label">सत्र निर्धारित</div></div>' +
          '<div class="stat-card"><div class="stat-num">' + rep.conducted + '</div><div class="stat-label">सत्र आयोजित</div></div>' +
          '<div class="stat-card"><div class="stat-num">' + rep.cancelled + '</div><div class="stat-label">सत्र रद्द</div></div>' +
          '<div class="stat-card"><div class="stat-num">' + rep.present + '/' + rep.absent + '/' + rep.excused + '</div><div class="stat-label">उपस्थित/अनुपस्थित/स्वीकृत</div></div>' +
          '<div class="stat-card"><div class="stat-num">' + (rep.percentage === null ? 'N/A' : rep.percentage + '%') + '</div><div class="stat-label">उपस्थिति (' + rep.numerator + '/' + rep.denominator + ')</div></div>' +
        '</div>' +
        '<p class="small muted">हर आँकड़ा सत्र और उपस्थिति रिकॉर्ड से गणना — कोई अनुमान/मैन्युअल योग नहीं।</p>' +
      '</div>' +

      '<h3 class="section-title">FOLLOW-UP REQUIRED (सहायक स्मरण)</h3>' +
      '<div class="card">' + (followAll ? '<ul class="point-list">' + followAll + '</ul>' : '<p class="muted">कोई बच्चा अनुवर्ती सूची में नहीं।</p>') + '</div>' +

      crossCentre);

    el('arApply').onclick = function () {
      A.state.attReportFilter = {
        from: el('arFrom').value, to: el('arTo').value,
        teacherId: el('arTeacher').value, className: el('arClass').value,
        moduleId: el('arModule').value, studentId: el('arChild').value,
        period: f.period, weekDate: f.weekDate, month: f.month
      };
      renderAttendanceReports();
    };
    el('arPeriodApply').onclick = function () {
      A.state.attReportFilter = A.state.attReportFilter || {};
      A.state.attReportFilter.period = el('arPeriod').value;
      if (el('arWeekDate')) A.state.attReportFilter.weekDate = el('arWeekDate').value;
      if (el('arMonth')) A.state.attReportFilter.month = el('arMonth').value;
      renderAttendanceReports();
    };
    el('arCsv').onclick = function () { exportAttendanceCsv(filteredSessions(), range); };
    el('arPrint').onclick = function () { window.print(); };
    Array.prototype.forEach.call(document.querySelectorAll('[data-areg]'), function (n) {
      n.onclick = function () {
        var session = null;
        (A.data.classSessions || []).forEach(function (s) { if (s.sessionId === n.getAttribute('data-areg')) session = s; });
        if (session) {
          attendanceRegisterModal(session, { name: A.state.adminName || 'व्यवस्थापक', id: A.state.adminId || 'primary' }, renderAttendanceReports);
        }
      };
    });
  }

  function exportAttendanceCsv(sessions, range) {
    var A = global.App;
    var Att = global.Attendance;
    var store = { classSessions: A.data.classSessions, attendance: A.data.attendance, profiles: A.data.profiles };
    var rows = [];
    rows.push(['केंद्र', 'सत्र ID', 'तिथि', 'मॉड्यूल', 'विषय', 'शिक्षक', 'स्थिति', 'छात्र ID', 'नाम', 'उपस्थिति', 'दर्ज किया', 'सुधार इतिहास'].map(csvCell).join(','));
    sessions.forEach(function (s) {
      var tName = '';
      (A.data.teachers || []).forEach(function (t) { if (t.id === s.teacherId) tName = t.name; });
      var mod = C.moduleById(s.moduleId);
      var recs = (A.data.attendance || []).filter(function (r) { return r.sessionId === s.sessionId; });
      if (!recs.length) {
        rows.push([(A.data.settings || {}).labName || '', s.sessionId, s.date, mod ? mod.title : s.moduleId, s.topic || '', tName, s.status, '', '', 'दर्ज नहीं', '', ''].map(csvCell).join(','));
      }
      recs.forEach(function (r) {
        var child = null;
        (A.data.profiles || []).forEach(function (p) { if ((p.studentId || p.id) === r.studentId || p.id === r.childId) child = p; });
        var corr = (r.corrections || []).map(function (c) { return c.from + '->' + c.to + ' (' + c.reason + ')'; }).join('; ');
        rows.push([(A.data.settings || {}).labName || '', s.sessionId, s.date, mod ? mod.title : s.moduleId, s.topic || '', tName, s.status,
          r.studentId, child ? child.name : '', Att.ATT_HI[r.status] || r.status, A.formatDate(r.recordedAt), corr].map(csvCell).join(','));
      });
    });
    var csv = '\ufeff' + rows.join('\r\n');
    A.download('attendance-report-' + (range ? range.from + '_' + range.to : Date.now()) + '.csv', csv, 'text/csv;charset=utf-8');
    A.toast('उपस्थिति रिपोर्ट (CSV) डाउनलोड हो गई।');
  }

  function renderChildren() {
    var all = global.App.data.profiles;
    var rows = all.map(function (p) {
      var A = global.App;
      var ms = Object.keys(p.milestones || {}).length;
      var age = A.calcAge(p.dob);
      return '<tr data-id="' + esc(p.id) + '">' +
        '<td>' + A.avatarHtml(p, 'tiny') + '</td>' +
        '<td><strong>' + esc(p.name) + '</strong><br><span class="small muted">' +
          esc((A.dreamOf(p.dream) || {}).label || '-') + '</span></td>' +
        '<td>' + esc(A.classLabel(p.className) || '—') + '</td>' +
        '<td>' + esc(p.school || '—') + '</td>' +
        '<td>' + esc(p.dob || '—') + '<br><span class="small muted">उम्र: ' + esc(age ? A.formatAge(age) : '—') + '</span></td>' +
        '<td>' + identityChip(p) + '</td>' +
        '<td>' + A.formatDate(p.createdAt) + '</td>' +
        '<td>' + ms + ' माइलस्टोन</td>' +
        '<td>' + (p.active === false ? '<span class="chip off">निष्क्रिय</span>' : '<span class="chip on">सक्रिय</span>') + '</td>' +
        '<td class="row-actions tight action-col">' +
          '<button class="btn btn-outline small-btn" data-view="' + esc(p.id) + '">देखें</button>' +
          '<button class="btn btn-ghost small-btn" data-del="' + esc(p.id) + '">हटाएँ</button>' +
        '</td>' +
      '</tr>';
    }).join('');

    adminShell('सभी बच्चों के रिकॉर्ड',
      '<div class="toolbar">' +
        '<div class="search-box">' + IC('search') + '<input class="field" id="searchInput" placeholder="नाम से खोजें…"></div>' +
        '<button class="btn btn-outline" id="csvBtn2">' + IC('download') + ' CSV निर्यात</button>' +
      '</div>' +
      '<div class="card table-card">' +
        (all.length
          ? '<table class="records" id="recordsTable"><thead><tr>' +
            '<th></th><th>नाम और सपना</th><th>कक्षा</th><th>स्कूल</th><th>जन्मतिथि / उम्र</th>' +
            '<th>पहचान स्थिति</th><th>बनाई गई</th><th>प्रगति</th><th>स्थिति</th><th class="action-col">कार्य</th>' +
            '</tr></thead><tbody>' + rows + '</tbody></table>'
          : '<div class="empty-state"><div class="empty-icon">' + IC('mascotWave') + '</div>' +
            '<p class="muted">अभी कोई बच्चा पंजीकृत नहीं है। ऐप में जाकर पहली प्रोफ़ाइल बनाएँ।</p></div>') +
      '</div>'
    );

    el('csvBtn2').onclick = exportCsv;

    var search = el('searchInput');
    if (search) {
      search.oninput = function () {
        var q = search.value.trim().toLowerCase();
        var table = el('recordsTable');
        if (!table) return;
        Array.prototype.forEach.call(table.tBodies[0].rows, function (r) {
          var hay = (r.cells[1].textContent + ' ' + r.cells[2].textContent + ' ' + r.cells[3].textContent).toLowerCase();
          r.style.display = hay.indexOf(q) === -1 ? 'none' : '';
        });
      };
    }

    Array.prototype.forEach.call(document.querySelectorAll('[data-view]'), function (n) {
      n.onclick = function () { global.App.go('#/admin/child/' + n.getAttribute('data-view')); };
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-del]'), function (n) {
      n.onclick = function () { confirmDelete(n.getAttribute('data-del')); };
    });
  }

  function confirmDelete(id) {
    var p = global.App.getProfile(id);
    if (!p) return;
    global.App.openModal(
      '<h3>रिकॉर्ड हटाएँ?</h3>' +
      '<p class="muted"><strong>' + esc(p.name) + '</strong> का पूरा रिकॉर्ड (प्रोफ़ाइल, फ़ोटो और प्रगति) स्थायी रूप से हट जाएगा। यह वापस नहीं आएगा।</p>' +
      '<div class="modal-actions">' +
        '<button class="btn btn-ghost" id="delCancel">रद्द करें</button>' +
        '<button class="btn btn-danger" id="delOk">हाँ, हटाएँ</button>' +
      '</div>'
    );
    el('delCancel').onclick = global.App.closeModal;
    el('delOk').onclick = function () {
      var idx = global.App.data.profiles.indexOf(p);
      if (idx >= 0) global.App.data.profiles.splice(idx, 1);
      global.App.saveProfiles().then(function () {
        global.App.closeModal();
        global.App.toast('रिकॉर्ड हटा दिया गया।');
        if (global.App.state.profileId === id) global.App.state.profileId = null;
        global.App.go('#/admin/children');
      });
    };
  }

  function identityPanelHtml(p) {
    var A = global.App;
    var idn = ensureIdentity(p);
    var histRows = (idn.history || []).slice().reverse().map(function (h) {
      var labels = {
        verification_submitted: 'शिक्षक ने भौतिक दस्तावेज़ जाँच की पुष्टि भेजी',
        approved: 'केंद्र व्यवस्थापक ने स्वीकृत (APPROVED) किया',
        not_approved: 'केंद्र व्यवस्थापक ने अस्वीकृत (NOT APPROVED) किया',
        returned_for_reverification: 'पुनः सत्यापन के लिए लौटाया गया (Re-verification requested)',
        master_override_approved: 'मास्टर व्यवस्थापक ने स्वीकृत किया (override)',
        master_override_not_approved: 'मास्टर व्यवस्थापक ने अस्वीकृत/रद्द किया (override)',
        master_override_pending: 'मास्टर व्यवस्थापक ने निर्णय रद्द कर फिर से लंबित किया (override)'
      };
      return '<li><span class="tick">' + IC(h.action.indexOf('approved') > -1 && h.action !== 'not_approved' ? 'check' : 'clock') + '</span>' +
        '<div><strong>' + esc(labels[h.action] || h.action) + '</strong><br>' +
        '<span class="small muted">' + esc(h.role) + ' · ' + esc(h.by) + (h.byId ? ' (ID: ' + esc(h.byId) + ')' : '') + ' · ' + esc(A.formatDate(h.at)) + '</span>' +
        (h.reason ? '<br><span class="small">कारण: ' + esc(h.reason) + '</span>' : '') + '</div></li>';
    }).join('');

    var canDecide = idn.stage === 'verified' && idn.status === 'pending';
    return '<div class="card consent-card">' +
      '<div class="consent-grid">' +
        '<div><span class="muted small">वर्तमान स्थिति</span><br>' + identityChip(p) + '</div>' +
        '<div><span class="muted small">छात्र ID (स्थायी)</span><br><strong>' + esc(p.studentId || '—') + '</strong></div>' +
        '<div><span class="muted small">शिक्षक सत्यापन</span><br>' +
          (idn.stage === 'verified'
            ? '<span class="chip on">जाँच की पुष्टि प्राप्त</span>'
            : '<span class="chip off">अभी नहीं</span>') + '</div>' +
        '<div><span class="muted small">सत्यापित किसने (Teacher ID / नाम)</span><br>' +
          esc(idn.verifiedByName || '—') + (idn.verifiedById ? ' <span class="small muted">(ID: ' + esc(idn.verifiedById) + ')</span>' : '') + '</div>' +
        '<div><span class="muted small">सत्यापन दिनांक-समय</span><br>' + esc(idn.verifiedAt ? A.formatDate(idn.verifiedAt) : '—') + '</div>' +
        '<div><span class="muted small">सत्यापन पुष्टि</span><br><span class="small">' + esc(idn.verificationNote || '—') + '</span></div>' +
        '<div><span class="muted small">निर्णय (Admin ID / नाम)</span><br>' + esc(idn.reviewedBy || '—') + (idn.reviewedById ? ' <span class="small muted">(ID: ' + esc(idn.reviewedById) + ')</span>' : '') + '</div>' +
        '<div><span class="muted small">निर्णय दिनांक-समय</span><br>' + esc(idn.reviewedAt ? A.formatDate(idn.reviewedAt) : '—') + '</div>' +
        '<div><span class="muted small">आंतरिक कारण</span><br><span class="small">' + esc(idn.reason || '—') + '</span></div>' +
      '</div>' +
      '<p class="note small">नोट: पहचान दस्तावेज़ का कोई नंबर, चित्र या स्कैन यहाँ संग्रहित नहीं होता — ' +
        'शिक्षक केवल भौतिक जाँच की पुष्टि दर्ज करता है। यह स्थिति सीखने की प्रगति से अलग है।</p>' +
      (canDecide
        ? '<div class="row-actions tight">' +
            '<label class="field-label" style="width:100%">निर्णय का आंतरिक कारण (वैकल्पिक)</label>' +
            '<input class="field" id="idReason" placeholder="जैसे: दस्तावेज़ स्पष्ट दिखा">' +
            '<button class="btn btn-green" id="idApprove">' + IC('check') + ' APPROVED करें</button>' +
            '<button class="btn btn-danger" id="idReject">NOT APPROVED करें</button>' +
          '</div>'
        : '') +
      ((A.state.masterLoggedIn && idn.stage === 'verified')
        ? '<div class="row-actions tight">' +
            '<button class="btn btn-outline" id="idOverride">' + IC('edit') + ' निर्णय बदलें / रद्द करें (Master)</button>' +
          '</div>'
        : '') +
      '<h4>स्वीकृति इतिहास (Approval History)</h4>' +
      '<ul class="point-list compact">' + (histRows || '<li><span class="tick">' + IC('clock') + '</span>अभी कोई प्रविष्टि नहीं</li>') + '</ul>' +
    '</div>';
  }

  function renderChild(id) {
    var p = global.App.getProfile(id);
    if (!p) { global.App.go('#/admin/children'); return; }

    var moduleHtml = C.modules.map(function (mod) {
      var mp = moduleProgress(p, mod);
      var acts = [];
      mod.steps.forEach(function (step) {
        if ((step.type === 'activity' || step.type === 'practical') && step.activity) {
          var done = p.progress && p.progress[mod.id] && p.progress[mod.id].activities[step.activity.id];
          acts.push('<li><span class="tick">' + IC(done ? 'check' : 'clock') + '</span>' +
            esc(step.activity.title) + (done ? ' — पूरा' : ' — बाकी') + '</li>');
        }
      });
      return '<div class="card">' +
        '<div class="bar-label"><span class="mini-icon">' + IC(mod.icon) + '</span><strong>' + esc(mod.title) + '</strong></div>' +
        '<div class="progress tall"><div class="progress-fill" style="width:' + mp.pct + '%;background:' + mod.color + '"></div></div>' +
        '<p class="small muted">' + mp.done + ' / ' + mp.total + ' कदम' + (mp.completed ? ' · अध्याय पूरा' : '') + '</p>' +
        '<ul class="point-list compact">' + acts.join('') + '</ul>' +
      '</div>';
    }).join('');

    var msHtml = Object.keys(C.milestones).map(function (k) {
      var got = p.milestones && p.milestones[k];
      return '<div class="ms-card small' + (got ? ' earned' : '') + '">' +
        '<div class="ms-icon">' + IC(got ? 'medal' : 'lock') + '</div>' +
        '<strong>' + esc(C.milestones[k].label) + '</strong>' +
        '<span class="small muted">' + (got ? global.App.formatDate(got) : 'बाकी') + '</span></div>';
    }).join('');

    var A = global.App;
    var cons = A.consentOf(p);
    var age = A.calcAge(p.dob);

    var classOpts = '<option value="">— कक्षा चुनें —</option>' + A.classList().map(function (c) {
      return '<option value="' + c + '"' + (String(p.className) === c ? ' selected' : '') + '>' + A.classLabel(c) + '</option>';
    }).join('');

    var photoConsentState = cons.photoConsent === true
      ? '<span class="chip on">फ़ोटो-सहमति दर्ज</span>'
      : (cons.photoConsent === false
        ? '<span class="chip off">सहमति नहीं / वापस ली गई</span>'
        : '<span class="chip off">सहमति दर्ज नहीं</span>');

    adminShell('बच्चे की प्रोफ़ाइल',
      '<div class="card profile-detail">' +
        '<div class="detail-left">' +
          A.avatarHtml(p, 'big') +
          '<h2>' + esc(p.name) + '</h2>' +
          '<p class="muted">' + esc(A.classLabel(p.className) || 'कक्षा दर्ज नहीं') + '</p>' +
          '<p class="muted">' + esc(p.school || 'स्कूल दर्ज नहीं') + '</p>' +
          '<p class="muted">' + esc((A.dreamOf(p.dream) || {}).label || 'सपना नहीं चुना') + '</p>' +
          '<p class="small muted">जन्मतिथि: ' + esc(p.dob || '—') + '<br>उम्र: ' + esc(age ? A.formatAgeFull(age) : '—') + '</p>' +
          '<p class="small muted">बनाई गई: ' + A.formatDate(p.createdAt) + '<br>' +
            'अंतिम अद्यतन: ' + A.formatDate(p.updatedAt) + '</p>' +
          '<span class="chip ' + (p.active === false ? 'off' : 'on') + '">' + (p.active === false ? 'निष्क्रिय' : 'सक्रिय') + '</span>' +
        '</div>' +
        '<div class="detail-right">' +
          '<h3>प्रोफ़ाइल बदलें</h3>' +
          '<label class="field-label">नाम</label>' +
          '<input class="field" id="cdName" value="' + esc(p.name) + '">' +
          '<label class="field-label">कक्षा (Class / Kaksha)</label>' +
          '<select class="field" id="cdClass">' + classOpts + '</select>' +
          '<label class="field-label">स्कूल का नाम (School Name)</label>' +
          '<input class="field" id="cdSchool" value="' + esc(p.school || '') + '">' +
          '<label class="field-label">जन्मतिथि (Date of Birth)</label>' +
          '<input class="field" type="date" id="cdDob" value="' + esc(p.dob || '') + '" max="' + A.todayISO() + '" min="1900-01-01">' +
          '<div class="age-box" id="cdAgeBox"><span class="muted small">उम्र: ' + esc(age ? A.formatAgeFull(age) : '—') + '</span></div>' +
          '<label class="field-label">सपना</label>' +
          '<select class="field" id="cdDream">' +
            '<option value="">— चुनें —</option>' +
            C.dreams.map(function (d) {
              return '<option value="' + d.id + '"' + (p.dream === d.id ? ' selected' : '') + '>' + esc(d.label) + '</option>';
            }).join('') +
          '</select>' +
          '<label class="field-label">असाइन किया गया शिक्षक</label>' +
          '<select class="field" id="cdTeacher">' +
            '<option value="">— कोई नहीं —</option>' +
            (A.data.teachers || []).filter(function (t) { return t.active !== false; }).map(function (t) {
              return '<option value="' + esc(t.id) + '"' + (p.teacherId === t.id ? ' selected' : '') + '>' + esc(t.name) + '</option>';
            }).join('') +
          '</select>' +
          '<label class="field-label">फ़ोटो</label>' +
          '<div class="photo-actions">' +
            '<input type="file" id="cdFile" accept="image/*" class="hidden-input">' +
            '<button class="btn btn-outline" id="cdUpload">' + IC('camera') + ' फ़ोटो बदलें</button>' +
            '<button class="btn btn-ghost" id="cdRemovePhoto">' + IC('bin') + ' फ़ोटो हटाएँ</button>' +
          '</div>' +
          '<p class="note small">फ़ोटो तभी दिखती है जब फ़ोटो-सहमति दर्ज हो। अनुमति के बिना फ़ोटो नहीं दिखाई जाती।</p>' +
          '<div class="row-actions tight">' +
            '<button class="btn btn-primary" id="cdSave">' + IC('save') + ' सहेजें</button>' +
            '<button class="btn btn-outline" id="cdToggle">' + (p.active === false ? 'सक्रिय करें' : 'निष्क्रिय करें') + '</button>' +
            '<button class="btn btn-danger" id="cdDelete">' + IC('bin') + ' रिकॉर्ड हटाएँ</button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<h3 class="section-title">सहमति रिकॉर्ड (Consent Record)</h3>' +
      '<div class="card consent-card">' +
        '<div class="consent-grid">' +
          '<div><span class="muted small">नियम एवं गोपनीयता स्वीकृति</span><br>' +
            (cons.termsAccepted ? '<span class="chip on">स्वीकृत</span>' : '<span class="chip off">दर्ज नहीं</span>') + '</div>' +
          '<div><span class="muted small">स्वीकृति दिनांक</span><br>' + esc(cons.acceptedAt ? A.formatDate(cons.acceptedAt) : '—') + '</div>' +
          '<div><span class="muted small">नियम संस्करण</span><br>' + esc(cons.termsVersion || '—') + '</div>' +
          '<div><span class="muted small">अभिभावक का नाम</span><br>' + esc(cons.parentName || '—') + '</div>' +
          '<div><span class="muted small">बच्चे से संबंध</span><br>' + esc(cons.relationship || '—') + '</div>' +
          '<div><span class="muted small">फ़ोटो-सहमति</span><br>' + photoConsentState + '</div>' +
          '<div><span class="muted small">फ़ोटो-सहमति दिनांक</span><br>' + esc(cons.photoConsentAt ? A.formatDate(cons.photoConsentAt) : '—') + '</div>' +
          '<div><span class="muted small">सहमति वापसी दिनांक</span><br>' + esc(cons.photoConsentWithdrawnAt ? A.formatDate(cons.photoConsentWithdrawnAt) : '—') + '</div>' +
          '<div><span class="muted small">रिकॉर्ड प्रकार</span><br>' +
            (cons.migrated
              ? '<span class="chip off">पुराना रिकॉर्ड — सहमति स्थानांतरित, कृपया जाँचकर पुष्टि करें</span>'
              : '<span class="chip on">नया रिकॉर्ड — सहमति फ़ॉर्म से दर्ज</span>') + '</div>' +
        '</div>' +
        '<div class="row-actions tight">' +
          (cons.photoConsent === true
            ? '<button class="btn btn-danger" id="cdWithdrawPhoto">फ़ोटो-सहमति वापस लें</button>'
            : '<button class="btn btn-green" id="cdGrantPhoto">फ़ोटो-सहमति दर्ज करें</button>') +
        '</div>' +
        '<p class="small muted">सहमति वापस लेते ही बच्चे की फ़ोटो हर जगह दिखनी बंद हो जाती है। रिकॉर्ड और सीखने की प्रगति बनी रहती है।</p>' +
      '</div>' +

      '<h3 class="section-title">पहचान स्वीकृति (Identity Approval)</h3>' +
      identityPanelHtml(p) +

      '<h3 class="section-title">सीखने के माइलस्टोन</h3>' +
      '<div class="ms-grid">' + msHtml + '</div>' +

      '<h3 class="section-title">अध्याय और गतिविधियाँ</h3>' +
      '<div class="learn-list">' + moduleHtml + '</div>' +

      '<div class="row-actions">' +
        '<button class="btn btn-ghost" data-go="#/admin/children">' + IC('back') + ' सूची में वापस</button>' +
      '</div>'
    );

    var photoData = A.photoAllowed(p) ? p.photo : (p.photo || null);

    el('cdDob').oninput = el('cdDob').onchange = function () {
      var a = A.calcAge(el('cdDob').value);
      el('cdAgeBox').innerHTML = '<span class="muted small">उम्र: ' + esc(a ? A.formatAgeFull(a) : '—') + '</span>';
    };
    el('cdUpload').onclick = function () {
      if (A.consentOf(p).photoConsent !== true) {
        return global.App.toast('पहले फ़ोटो-सहमति दर्ज करें, फिर फ़ोटो बदलें।', 'err');
      }
      el('cdFile').click();
    };
    el('cdFile').onchange = function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      resize(file, 360).then(function (url) {
        photoData = url;
        global.App.toast('नई फ़ोटो तैयार है — सहेजें दबाएँ।');
      });
    };
    el('cdRemovePhoto').onclick = function () {
      photoData = null;
      global.App.toast('फ़ोटो हटा दी जाएगी — सहेजें दबाएँ।');
    };

    /* पहचान स्वीकृति — निर्णय बटन */
    var idApproveBtn = el('idApprove');
    if (idApproveBtn) {
      idApproveBtn.onclick = function () {
        decideIdentity(p, 'approved', el('idReason').value.trim(), 'Centre Administrator').then(function () {
          A.toast('प्रोफ़ाइल स्वीकृत (APPROVED) कर दी गई।');
          renderChild(id);
        }).catch(function (e) {
          if (e && e.message === 'SELF_APPROVAL') {
            A.toast('आप स्वयं सत्यापन देने वाले हैं — कोई अन्य व्यवस्थापक स्वीकृति दें।', 'err');
          } else {
            A.toast('निर्णय दर्ज नहीं हो सका।', 'err');
          }
        });
      };
    }
    var idRejectBtn = el('idReject');
    if (idRejectBtn) {
      idRejectBtn.onclick = function () {
        decideIdentity(p, 'not_approved', el('idReason').value.trim(), 'Centre Administrator').then(function () {
          A.toast('प्रोफ़ाइल अस्वीकृत (NOT APPROVED) दर्ज की गई।');
          renderChild(id);
        }).catch(function (e) {
          if (e && e.message === 'SELF_APPROVAL') {
            A.toast('आप स्वयं सत्यापन देने वाले हैं — कोई अन्य व्यवस्थापक निर्णय दें।', 'err');
          } else {
            A.toast('निर्णय दर्ज नहीं हो सका।', 'err');
          }
        });
      };
    }
    var idReturnBtn = el('idReturn');
    if (idReturnBtn) {
      idReturnBtn.onclick = function () {
        returnForReverification(p, el('idReason') ? el('idReason').value.trim() : '').then(function () {
          A.toast('प्रोफ़ाइल पुनः सत्यापन के लिए लौटा दी गई।');
          renderChild(id);
        });
      };
    }
    var idOverrideBtn = el('idOverride');
    if (idOverrideBtn) {
      idOverrideBtn.onclick = function () {
        A.openModal(
          '<h3>मास्टर व्यवस्थापक — निर्णय बदलें / रद्द करें</h3>' +
          '<p class="muted">वर्तमान स्थिति: <strong>' + esc(A.identityStatus(p).label) + '</strong></p>' +
          '<label class="field-label">नया निर्णय</label>' +
          '<select class="field" id="ovDecision">' +
            '<option value="approved">APPROVED (स्वीकृत)</option>' +
            '<option value="not_approved">NOT APPROVED (अस्वीकृत)</option><option value="revoked">REVOKED (रद्द — पहले स्वीकृति रद्द)</option>' +
            '<option value="pending">Pending (फिर से लंबित)</option>' +
          '</select>' +
          '<label class="field-label">कारण (दस्तावेज़ीकरण हेतु अनिवार्य)</label>' +
          '<input class="field" id="ovReason" placeholder="जैसे: दस्तावेज़ पुनः जाँचा गया">' +
          '<div class="modal-actions">' +
            '<button class="btn btn-ghost" id="ovCancel">रद्द करें</button>' +
            '<button class="btn btn-primary" id="ovSave">दर्ज करें</button>' +
          '</div>');
        el('ovCancel').onclick = A.closeModal;
        el('ovSave').onclick = function () {
          var dec = el('ovDecision').value;
          var reason = el('ovReason').value.trim();
          if (reason.length < 3) return A.toast('कृपया कारण लिखें (दस्तावेज़ीकरण आवश्यक है)।', 'err');
          if (dec === 'pending') {
            p.identity.status = 'pending';
            p.identity.decision = 'pending';
            p.identity.reviewedBy = A.masterName();
            p.identity.reviewedAt = Date.now();
            p.identity.reason = reason;
            pushIdentityHistory(p, 'master_override_pending', reason, 'Master Administrator', A.masterName());
            A.saveProfiles().then(function () {
              A.closeModal();
              A.toast('निर्णय रद्द कर फिर से लंबित किया गया।');
              renderChild(id);
            });
          } else {
            overrideIdentity(p, dec, reason).then(function () {
              A.closeModal();
              A.toast('मास्टर निर्णय दर्ज हो गया।');
              renderChild(id);
            });
          }
        };
      };
    }

    var withdrawBtn = el('cdWithdrawPhoto');
    if (withdrawBtn) {
      withdrawBtn.onclick = function () {
        p.consent = p.consent || {};
        p.consent.photoConsent = false;
        p.consent.photoConsentAt = null;
        p.consent.photoConsentWithdrawnAt = Date.now();
        p.consent.updatedAt = Date.now();
        p.photo = null;
        p.updatedAt = Date.now();
        global.App.saveProfiles().then(function () {
          global.App.toast('फ़ोटो-सहमति वापस ले ली गई। फ़ोटो अब नहीं दिखेगी।');
          renderChild(id);
        });
      };
    }
    var grantBtn = el('cdGrantPhoto');
    if (grantBtn) {
      grantBtn.onclick = function () {
        p.consent = p.consent || {};
        p.consent.photoConsent = true;
        p.consent.photoConsentAt = Date.now();
        p.consent.photoConsentWithdrawnAt = null;
        p.consent.updatedAt = Date.now();
        p.updatedAt = Date.now();
        global.App.saveProfiles().then(function () {
          global.App.toast('फ़ोटो-सहमति दर्ज कर दी गई।');
          renderChild(id);
        });
      };
    }

    el('cdSave').onclick = function () {
      var name = el('cdName').value.trim();
      var dob = el('cdDob').value;
      if (name.length < 2) return global.App.toast('नाम ठीक से लिखें।', 'err');
      if (dob && !A.calcAge(dob)) return global.App.toast('जन्मतिथि सही नहीं है। आज या उससे पहले की तारीख चुनें।', 'err');
      p.name = name;
      p.className = el('cdClass').value || '';
      p.school = el('cdSchool').value.trim();
      p.dob = dob;
      p.dream = el('cdDream').value || null;
      p.teacherId = el('cdTeacher').value || null;
      if (A.consentOf(p).photoConsent === true) {
        p.photo = photoData;
      } else {
        p.photo = null;
      }
      p.updatedAt = Date.now();
      global.App.saveProfiles().then(function () {
        global.App.toast('प्रोफ़ाइल सहेज दी गई।');
        renderChild(id);
      });
    };
    el('cdToggle').onclick = function () {
      p.active = (p.active === false);
      p.updatedAt = Date.now();
      global.App.saveProfiles().then(function () {
        global.App.toast(p.active ? 'प्रोफ़ाइल सक्रिय कर दी गई।' : 'प्रोफ़ाइल निष्क्रिय कर दी गई।');
        renderChild(id);
      });
    };
    el('cdDelete').onclick = function () { confirmDelete(id); };
  }

  function resize(file, maxSize) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = reject;
      reader.onload = function () {
        var img = new Image();
        img.onerror = reject;
        img.onload = function () {
          var scale = Math.min(1, maxSize / Math.max(img.width, img.height));
          var canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          try { resolve(canvas.toDataURL('image/jpeg', 0.82)); }
          catch (e) { resolve(reader.result); }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function renderSettings() {
    var s = global.App.data.settings;

    adminShell('सेटिंग्स, बैकअप और पुनर्स्थापना',
      '<div class="card">' +
        '<h3>व्यवस्थापक पासवर्ड बदलें</h3>' +
        '<label class="field-label">नया पासवर्ड</label>' +
        '<input class="field" type="password" id="pwNew" placeholder="कम से कम 6 अक्षर">' +
        '<label class="field-label">नया पासवर्ड दोबारा</label>' +
        '<input class="field" type="password" id="pwNew2">' +
        '<button class="btn btn-primary" id="pwSave">पासवर्ड बदलें</button>' +
      '</div>' +

      '<div class="card">' +
        '<h3>फैसिलिटेटर PIN बदलें</h3>' +
        '<p class="muted small">यह PIN प्रोफ़ाइल बनाने/बदलने और प्रगति रीसेट करने के लिए लगता है।</p>' +
        '<label class="field-label">नया PIN (4-6 अंक)</label>' +
        '<input class="field" type="password" inputmode="numeric" id="pinNew">' +
        '<label class="field-label">नया PIN दोबारा</label>' +
        '<input class="field" type="password" inputmode="numeric" id="pinNew2">' +
        '<button class="btn btn-primary" id="pinSave">PIN बदलें</button>' +
      '</div>' +

      '<div class="card">' +
        '<h3>मास्टर व्यवस्थापक पासवर्ड बदलें</h3>' +
        '<p class="muted small">मास्टर डैशबोर्ड (सभी गतिविधियों की पूरी जानकारी) इसी पासवर्ड से खुलता है।</p>' +
        '<label class="field-label">नया मास्टर पासवर्ड</label>' +
        '<input class="field" type="password" id="msNew" placeholder="कम से कम 6 अक्षर">' +
        '<label class="field-label">नया मास्टर पासवर्ड दोबारा</label>' +
        '<input class="field" type="password" id="msNew2">' +
        '<button class="btn btn-primary" id="msSave">मास्टर पासवर्ड बदलें</button>' +
      '</div>' +

      '<div class="card">' +
        '<h3>व्यवस्थापक खाते (Administrator Accounts)</h3>' +
        '<p class="muted small">मास्टर व्यवस्थापक (Dr Deepa Shukla) अतिरिक्त व्यवस्थापक खाते बना सकती हैं। ' +
          'मुख्य व्यवस्थापक पासवर्ड भी यहीं से बदलें।</p>' +
        '<div class="card table-card" style="margin:10px 0">' +
          ((global.App.data.admins || []).length
            ? '<table class="records"><thead><tr><th>नाम</th><th>उपयोगकर्ता नाम</th><th class="action-col">कार्य</th></tr></thead><tbody>' +
              (global.App.data.admins || []).map(function (acc) {
                return '<tr><td>' + esc(acc.name) + '</td><td>@' + esc(acc.username) + '</td>' +
                  '<td><button class="btn btn-ghost small-btn" data-adel="' + esc(acc.id) + '">हटाएँ</button></td></tr>';
              }).join('') + '</tbody></table>'
            : '<p class="muted small">अभी कोई अतिरिक्त व्यवस्थापक खाता नहीं।</p>') +
        '</div>' +
        '<label class="field-label">नाम</label>' +
        '<input class="field" id="accName" placeholder="जैसे: श्री अनिल शर्मा">' +
        '<label class="field-label">उपयोगकर्ता नाम</label>' +
        '<input class="field" id="accUser" placeholder="जैसे: anil">' +
        '<label class="field-label">पासवर्ड</label>' +
        '<input class="field" type="password" id="accPw" placeholder="कम से कम 4 अक्षर">' +
        '<div class="row-actions tight"><button class="btn btn-primary" id="accAdd">व्यवस्थापक खाता जोड़ें</button></div>' +
        '<hr style="border:none;border-top:2px solid var(--line);margin:14px 0">' +
        '<label class="field-label">मुख्य व्यवस्थापक पासवर्ड बदलें</label>' +
        '<input class="field" type="password" id="adPwNew" placeholder="नया मुख्य व्यवस्थापक पासवर्ड">' +
        '<div class="row-actions tight"><button class="btn btn-outline" id="adPwSave">मुख्य पासवर्ड बदलें</button></div>' +
      '</div>' +

      '<div class="card">' +
        '<h3>डेटा बैकअप और पुनर्स्थापना</h3>' +
        '<ul class="point-list">' +
          '<li>बैकअप में सभी बच्चों के रिकॉर्ड, फ़ोटो और प्रगति शामिल होती है।</li>' +
          '<li>बैकअप फ़ाइल को सुरक्षित जगह (ताले वाली अलमारी / पासवर्ड-सुरक्षित ड्राइव) में रखें।</li>' +
          '<li>पुनर्स्थापना में वर्तमान डेटा बैकअप फ़ाइल से बदल जाएगा।</li>' +
        '</ul>' +
        '<div class="row-actions tight">' +
          '<button class="btn btn-primary" id="backupBtn2">' + IC('save') + ' बैकअप बनाएँ</button>' +
          '<input type="file" id="restoreFile" accept=".json,application/json" class="hidden-input">' +
          '<button class="btn btn-outline" id="restoreBtn">' + IC('download') + ' बैकअप से पुनर्स्थापित करें</button>' +
        '</div>' +
      '</div>' +

      '<div class="card">' +
        '<h3>पूरा डेटा मिटाएँ</h3>' +
        '<p class="muted small">यह सभी बच्चों के रिकॉर्ड और सेटिंग्स मिटा देगा। केवल तभी करें जब लैब कंप्यूटर किसी और को सौंपना हो।</p>' +
        '<button class="btn btn-danger" id="wipeBtn">' + IC('bin') + ' सारा डेटा मिटाएँ</button>' +
      '</div>' +

      '<div class="card">' +
        '<h3>संस्था की जानकारी</h3>' +
        '<label class="field-label">लैब का नाम</label>' +
        '<input class="field" id="labName" value="' + esc(s.labName || 'Ujjawal Computer Lab') + '">' +
        '<button class="btn btn-outline" id="labSave">सहेजें</button>' +
      '</div>'
    );

    el('pwSave').onclick = function () {
      var a = el('pwNew').value, b = el('pwNew2').value;
      if (a.length < 6) return global.App.toast('पासवर्ड कम से कम 6 अक्षर का रखें।', 'err');
      if (a !== b) return global.App.toast('पासवर्ड मेल नहीं खाते।', 'err');
      var salt = global.UjHash.makeSalt();
      s.adminSalt = salt;
      s.adminHash = global.UjHash.hashPassword(a, salt);
      global.App.saveSettings().then(function () {
        global.App.toast('पासवर्ड बदल दिया गया।');
        el('pwNew').value = ''; el('pwNew2').value = '';
      });
    };

    el('pinSave').onclick = function () {
      var a = el('pinNew').value, b = el('pinNew2').value;
      if (!/^\d{4,6}$/.test(a)) return global.App.toast('PIN 4 से 6 अंकों का रखें।', 'err');
      if (a !== b) return global.App.toast('PIN मेल नहीं खाते।', 'err');
      var salt = global.UjHash.makeSalt();
      s.pinSalt = salt;
      s.pinHash = global.UjHash.hashPassword(a, salt);
      global.App.saveSettings().then(function () {
        global.App.toast('PIN बदल दिया गया।');
        el('pinNew').value = ''; el('pinNew2').value = '';
      });
    };

    el('msSave').onclick = function () {
      var a = el('msNew').value, b = el('msNew2').value;
      if (a.length < 6) return global.App.toast('मास्टर पासवर्ड कम से कम 6 अक्षर का रखें।', 'err');
      if (a !== b) return global.App.toast('मास्टर पासवर्ड मेल नहीं खाते।', 'err');
      var salt = global.UjHash.makeSalt();
      s.masterSalt = salt;
      s.masterHash = global.UjHash.hashPassword(a, salt);
      global.App.state.masterLoggedIn = true;
      global.App.saveSettings().then(function () {
        global.App.toast('मास्टर पासवर्ड बदल दिया गया।');
        el('msNew').value = ''; el('msNew2').value = '';
      });
    };

    el('accAdd').onclick = function () {
      var name = el('accName').value.trim();
      var user = el('accUser').value.trim().toLowerCase();
      var pw = el('accPw').value;
      if (name.length < 2) return global.App.toast('नाम लिखें।', 'err');
      if (!/^[a-z0-9._]{3,20}$/.test(user)) return global.App.toast('उपयोगकर्ता नाम 3-20 अक्षरों का रखें।', 'err');
      if (pw.length < 4) return global.App.toast('पासवर्ड कम से कम 4 अक्षर का रखें।', 'err');
      var A = global.App;
      var clash = (A.data.admins || []).some(function (x) { return x.username.toLowerCase() === user; }) ||
        (A.data.teachers || []).some(function (x) { return x.username.toLowerCase() === user; });
      if (clash) return A.toast('यह उपयोगकर्ता नाम पहले से है।', 'err');
      var salt = global.UjHash.makeSalt();
      A.data.admins = A.data.admins || [];
      A.data.admins.push({
        id: 'a' + Date.now().toString(36),
        name: name,
        username: user,
        salt: salt,
        passwordHash: global.UjHash.hashPassword(pw, salt),
        active: true,
        createdAt: Date.now()
      });
      A.saveAdmins().then(function () {
        A.toast('व्यवस्थापक खाता जुड़ गया: ' + name);
        renderSettings();
      });
    };
    Array.prototype.forEach.call(document.querySelectorAll('[data-adel]'), function (n) {
      n.onclick = function () {
        var A = global.App;
        var id = n.getAttribute('data-adel');
        A.data.admins = (A.data.admins || []).filter(function (x) { return x.id !== id; });
        A.saveAdmins().then(function () {
          A.toast('व्यवस्थापक खाता हटा दिया गया।');
          renderSettings();
        });
      };
    });
    el('adPwSave').onclick = function () {
      var pw = el('adPwNew').value;
      if (pw.length < 6) return global.App.toast('मुख्य पासवर्ड कम से कम 6 अक्षर का रखें।', 'err');
      var salt = global.UjHash.makeSalt();
      s.adminSalt = salt;
      s.adminHash = global.UjHash.hashPassword(pw, salt);
      global.App.saveSettings().then(function () {
        global.App.toast('मुख्य व्यवस्थापक पासवर्ड बदल दिया गया।');
        el('adPwNew').value = '';
      });
    };

    el('backupBtn2').onclick = backup;
    el('restoreBtn').onclick = function () { el('restoreFile').click(); };
    el('restoreFile').onchange = function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) restore(f);
    };

    el('wipeBtn').onclick = function () {
      global.App.openModal(
        '<h3>सारा डेटा मिटाएँ?</h3>' +
        '<p class="muted">सभी बच्चों के रिकॉर्ड, फ़ोटो, प्रगति और सेटिंग्स मिट जाएँगी। यह वापस नहीं आएगा।</p>' +
        '<div class="modal-actions">' +
          '<button class="btn btn-ghost" id="wipeCancel">रद्द करें</button>' +
          '<button class="btn btn-danger" id="wipeOk">हाँ, सब मिटाएँ</button>' +
        '</div>'
      );
      el('wipeCancel').onclick = global.App.closeModal;
      el('wipeOk').onclick = function () {
        Store.clearAll().then(function () {
          return global.App.loadAll();
        }).then(function () {
          global.App.state.adminLoggedIn = false;
          global.App.state.profileId = null;
          global.App.closeModal();
          global.App.toast('सारा डेटा मिटा दिया गया।');
          global.App.go('#/setup');
        });
      };
    };

    el('labSave').onclick = function () {
      s.labName = el('labName').value.trim() || 'Ujjawal Computer Lab';
      global.App.saveSettings().then(function () {
        global.App.toast('सहेज दिया गया।');
      });
    };
  }

  global.Admin = { render: render, exportCsv: exportCsv, backup: backup, restore: restore };
})(window);
