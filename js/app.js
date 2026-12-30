/* ============================================================
   Ujjawal बालमित्र - मुख्य एप्लिकेशन
   होम, बाल प्रोफ़ाइल, सीखने का क्षेत्र, प्रगति और उपलब्धियाँ
   ============================================================ */
(function (global) {
  'use strict';

  var AMP = String.fromCharCode(38);
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, AMP + 'amp;').replace(/</g, AMP + 'lt;').replace(/>/g, AMP + 'gt;')
      .replace(/"/g, AMP + 'quot;');
  }

  var C = global.UjContent;
  var IC = C.icon;

  var state = {
    profileId: null,
    adminLoggedIn: false,
    facUnlocked: false
  };

  var data = {
    settings: null,
    profiles: []
  };

  /* ---------------- सहायक ---------------- */
  function $(id) { return document.getElementById(id); }
  function view() { return $('view'); }

  function toast(message, kind) {
    var t = $('toast');
    if (!t) return;
    t.textContent = message;
    t.className = 'toast show' + (kind ? ' ' + kind : '');
    clearTimeout(t._timer);
    t._timer = setTimeout(function () { t.className = 'toast'; }, 2600);
  }

  function openModal(html) {
    var m = $('modal');
    $('modalCard').innerHTML = html;
    m.classList.remove('hidden');
  }
  function closeModal() {
    var m = $('modal');
    if (m) m.classList.add('hidden');
  }

  function download(filename, text, type) {
    var blob = new Blob([text], { type: type || 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 300);
  }

  function formatDate(ts) {
    if (!ts) return '-';
    try {
      return new Date(ts).toLocaleDateString('hi-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    } catch (e) {
      return new Date(ts).toISOString().slice(0, 10);
    }
  }

  /* ---------------- डेटा ---------------- */
  function loadAll() {
    return Store.get('settings', null).then(function (s) {
      data.settings = s;
      return Store.get('profiles', []);
    }).then(function (p) {
      data.profiles = p || [];
      return Store.get('labs', []);
    }).then(function (l) {
      data.labs = l || [];
      return Store.get('teachers', []);
    }).then(function (t) {
      data.teachers = t || [];
      return Store.get('admins', []);
    }).then(function (a) {
      data.admins = a || [];
      return Store.get('sessions', []);
    }).then(function (se) {
      data.sessions = se || [];
      return Store.get('signatories', []);
    }).then(function (sg) {
      data.signatories = sg || [];
      return Store.get('certificates', []);
    }).then(function (ce) {
      data.certificates = ce || [];
      return Store.get('skillConfig', null);
    }).then(function (sc) {
      data.skillConfig = sc || {};
      return Store.get('auditLog', []);
    }).then(function (al) {
      data.auditLog = al || [];
      return Store.get('classSessions', []);
    }).then(function (cs) {
      data.classSessions = cs || [];
      return Store.get('attendance', []);
    }).then(function (at) {
      data.attendance = at || [];
      return Store.get('followups', []);
    }).then(function (fu) {
      data.followups = fu || [];
      applySkillConfig();
      return migrateData();
    }).then(function () {
      return ensureMasterDefault();
    }).then(function () {
      return migrateSkillData();
    }).then(function () {
      return migrateAttendanceData();
    }).then(function () {
      return data;
    });
  }

  /* पुराने रिकॉर्ड को नए क्षेत्रों के साथ जोड़ना (पिछड़ी-संगत स्थानांतरण)
     - कोई डेटा मिटाया या रीसेट नहीं किया जाता।
     - पुरानी फ़ोटो पर ऑफ़लाइन सहमति-पत्र की सहमति मानी जाती है और
       रिकॉर्ड "स्थानांतरित" चिह्नित होता है ताकि व्यवस्थापक उसे जाँच सके। */
  function migrateData() {
    var changed = false;
    data.profiles.forEach(function (p) {
      if (!p.consent) {
        p.consent = {
          termsAccepted: true,
          termsVersion: 'pre-v1.0 (स्थानांतरित रिकॉर्ड)',
          acceptedAt: p.createdAt || Date.now(),
          migrated: true,
          parentName: '',
          relationship: '',
          parentConsent: true,
          photoConsent: !!p.photo,
          photoConsentAt: p.photo ? (p.createdAt || Date.now()) : null,
          photoConsentWithdrawnAt: null
        };
        changed = true;
      }
      if (typeof p.className === 'undefined') { p.className = ''; changed = true; }
      if (typeof p.school === 'undefined') { p.school = ''; changed = true; }
      if (typeof p.dob === 'undefined') { p.dob = ''; changed = true; }
      /* कड़ा नियम: कोई भी पहचान-दस्तावेज़ डेटा (राष्ट्रीय ID नंबर, दस्तावेज़ चित्र/स्कैन)
         कहीं संग्रहित नहीं होना चाहिए — किसी पुराने रिकॉर्ड में हो तो अपने आप मिटा दें */
      Object.keys(p).forEach(function (k) {
        if (/^a+d?h?a+r$/i.test(k) ||
            /^(id|identity)_?(number|proof|image|doc|card|scan)$/i.test(k) ||
            /^document_?(image|scan|copy)$/i.test(k)) {
          delete p[k];
          changed = true;
        }
      });
      /* स्थायी छात्र ID — जिन रिकॉर्ड में न हो, उन्हें एक बार दे दी जाती है (स्थायी, कभी नहीं बदलती) */
      if (!p.studentId) {
        p.studentId = '__PENDING__';
        changed = true;
      }
      /* पहचान स्वीकृति रिकॉर्ड — केवल सत्यापन/स्वीकृति स्थिति, दस्तावेज़ डेटा नहीं */
      if (!p.identity) {
        p.identity = { status: 'pending', stage: 'none', history: [] };
        changed = true;
      }
      /* गतिविधि रिकॉर्ड: पुराने true मान को समय-मुहर में बदलें (मास्टर डैशबोर्ड के लिए) */
      if (p.progress) {
        Object.keys(p.progress).forEach(function (mid) {
          var acts = p.progress[mid] && p.progress[mid].activities;
          if (!acts) return;
          Object.keys(acts).forEach(function (aid) {
            if (acts[aid] === true) {
              acts[aid] = p.updatedAt || p.createdAt || Date.now();
              changed = true;
            }
          });
        });
      }
    });

    /* स्थायी छात्र ID: बनाई गई तारीख के क्रम में एक बार आवंटित (स्थायी) */
    var pending = data.profiles.filter(function (p) { return p.studentId === '__PENDING__'; });
    if (pending.length) {
      pending.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
      pending.forEach(function (p) { p.studentId = nextStudentId(); });
      changed = true;
    }

    return changed ? saveProfiles() : Promise.resolve();
  }

  function saveProfiles() {
    return Store.set('profiles', data.profiles).catch(function (e) {
      // कोटा भरने पर फ़ोटो हटाकर दोबारा प्रयास
      data.profiles.forEach(function (p) { delete p.photo; });
      return Store.set('profiles', data.profiles).then(function () {
        toast('फ़ोटो की जगह कम थी, इसलिए रिकॉर्ड बिना फ़ोटो के सहेजे गए।');
      });
    });
  }

  function saveSettings() {
    return Store.set('settings', data.settings);
  }

  function saveLabs() {
    return Store.set('labs', data.labs || []);
  }

  function saveTeachers() {
    return Store.set('teachers', data.teachers || []);
  }

  function saveAdmins() {
    return Store.set('admins', data.admins || []);
  }

  function saveSessions() {
    return Store.set('sessions', data.sessions || []);
  }

  function saveSignatories() {
    return Store.set('signatories', data.signatories || []);
  }

  /* ============ प्रमाणपत्र PDF (पूरी तरह ऑफ़लाइन, कोई लाइब्रेरी नहीं) ============ */
  function imageToBytes(dataUrl) {
    var base64 = dataUrl.split(',')[1] || '';
    var bin = atob(base64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  /* न्यूनतम PDF: एक A4-लैंडस्केप पेज जिसमें प्रमाणपत्र की उच्च-गुणवत्ता JPEG छवि */
  function buildPdf(jpegBytes, imgW, imgH, pageW, pageH) {
    var enc = new TextEncoder();
    var chunks = [], offsets = [], total = 0;
    function push(b) { chunks.push(b); total += b.length; }
    function pushStr(s) { push(enc.encode(s)); }
    pushStr('%PDF-1.4\n');
    offsets[1] = total;
    pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    offsets[2] = total;
    pushStr('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
    offsets[3] = total;
    pushStr('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pageW + ' ' + pageH + ']\n' +
      '/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n');
    offsets[4] = total;
    pushStr('4 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + imgW + ' /Height ' + imgH +
      ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpegBytes.length + ' >>\nstream\n');
    push(jpegBytes);
    pushStr('\nendstream\nendobj\n');
    var content = 'q ' + pageW + ' 0 0 ' + pageH + ' 0 0 cm /Im0 Do Q';
    offsets[5] = total;
    pushStr('5 0 obj\n<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream\nendobj\n');
    var xrefPos = total;
    pushStr('xref\n0 6\n0000000000 65535 f \n');
    for (var i = 1; i <= 5; i++) {
      pushStr(('0000000000' + offsets[i]).slice(-10) + ' 00000 n \n');
    }
    pushStr('trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF');
    var out = new Uint8Array(total);
    var pos = 0;
    chunks.forEach(function (c) { out.set(c, pos); pos += c.length; });
    return out;
  }

  function downloadBytes(filename, bytes, mime) {
    var blob = new Blob([bytes], { type: mime || 'application/pdf' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 300);
  }

  /* A4 लैंडस्केप प्रमाणपत्र — उच्च रिज़ॉल्यूशन कैनवास (300 DPI)
     दोनों भाषाओं की टाइपोग्राफी; लोगो/हस्ताक्षर बिना विकृति (aspect-safe) */
  function drawCertificateCanvas(p, mod, certRec, signatory) {
    return new Promise(function (resolve) {
      var W = 3508, H = 2480;
      var canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      var ctx = canvas.getContext('2d');
      var FONT = '"Nirmala UI", "Mangal", "Noto Sans Devanagari", "Segoe UI", Arial, sans-serif';

      function drawAll(logo, signImg) {
        /* पृष्ठभूमि */
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, W, H);
        /* सुरुचिपूर्ण दोहरी सीमा */
        ctx.strokeStyle = '#1E3A8A';
        ctx.lineWidth = 12;
        roundRect(ctx, 60, 60, W - 120, H - 120, 28);
        ctx.stroke();
        ctx.strokeStyle = '#C9A227';
        ctx.lineWidth = 4;
        roundRect(ctx, 100, 100, W - 200, H - 200, 20);
        ctx.stroke();

        /* लोगो (अनुपात सुरक्षित) */
        if (logo) {
          var lh = 300, lw = logo.width * (lh / logo.height);
          ctx.drawImage(logo, (W - lw) / 2, 150, lw, lh);
        }
        /* ब्रांड */
        centerText(ctx, 'Ujjawal बालमित्र', 590, 'bold 108px ' + FONT, '#1E3A8A');
        centerText(ctx, 'उज्ज्वल बालमित्र · Ujjawal Computer Lab', 676, '52px ' + FONT, '#55607A');
        centerSpaced(ctx, 'CERTIFICATE OF COMPLETION', 840, 'bold 88px ' + FONT, '#B8860B', 10);
        centerText(ctx, 'सीखने का प्रमाणपत्र', 928, '56px ' + FONT, '#55607A');

        /* आधिकारिक मॉड्यूल शीर्षक */
        centerText(ctx, mod.titleEn || '', 1090, 'bold 92px ' + FONT, '#1E3A8A');
        centerText(ctx, mod.title, 1178, '62px ' + FONT, '#2D3748');
        ctx.strokeStyle = '#C9A227';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(W / 2 - 220, 1230);
        ctx.lineTo(W / 2 + 220, 1230);
        ctx.stroke();

        /* प्रस्तुति पंक्ति */
        centerText(ctx, 'This certificate is presented to', 1352, 'italic 56px ' + FONT, '#55607A');
        centerText(ctx, p.name, 1500, 'bold 150px ' + FONT, '#B8860B');
        var meta = 'Student ID: ' + (p.studentId || '—') + '   ·   Class/Kaksha: ' + (classLabel(p.className) || '—') +
          (p.school ? '   ·   School: ' + p.school : '');
        centerText(ctx, meta, 1596, '50px ' + FONT, '#2D3748');

        /* उपलब्धि कथन */
        wrapCenter(ctx, 'in recognition of successfully completing the ' + (mod.titleEn || '') +
          ' learning module under Ujjawal बालमित्र.', 1712, '50px ' + FONT, '#2D3748', W - 700, 62);
        wrapCenter(ctx, 'Ujjawal बालमित्र के अंतर्गत "' + mod.title +
          '" सीखने का मॉड्यूल सफलतापूर्वक पूरा करने के प्रतीक स्वरूप।', 1846, '48px ' + FONT, '#55607A', W - 700, 60);

        /* कौशल */
        centerSpaced(ctx, 'SKILLS DEVELOPED · विकसित कौशल', 1958, 'bold 52px ' + FONT, '#1E3A8A', 6);
        var skills = [];
        mod.steps.forEach(function (s) {
          if ((s.type === 'activity' || s.type === 'practical') && s.activity) skills.push(s.activity.title);
        });
        drawSkillChips(ctx, skills, 2006, FONT);

        /* हस्ताक्षर पंक्ति (काल्पनिक हस्ताक्षर कभी नहीं) */
        var cols = [W * 0.22, W * 0.5, W * 0.78];
        var signLabels = ['Teacher · शिक्षक', 'Centre Administrator · केंद्र व्यवस्थापक',
          (signatory ? signatory.designation : 'Chairperson / President') + ' · अध्यक्ष'];
        var signNames = [teacherNameFor(p), centreAdminNameFor(p), signatory ? signatory.name : 'अधिकृत हस्ताक्षर की प्रतीक्षा'];
        for (var ci = 0; ci < 3; ci++) {
          var x = cols[ci];
          centerTextAt(ctx, x, signNames[ci], 2160, '46px ' + FONT, '#2D3748');
          if (ci === 2 && signImg) {
            /* हस्ताक्षर छवि — अनुपात सुरक्षित (contain), कोई विकृति नहीं */
            var boxW = 380, boxH = 92;
            var iw = signImg.width, ih = signImg.height;
            var scale = Math.min(boxW / iw, boxH / ih);
            var dw = iw * scale, dh = ih * scale;
            ctx.drawImage(signImg, x - dw / 2, 2185 + (boxH - dh) / 2, dw, dh);
          } else {
            ctx.strokeStyle = '#2D3748';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(x - 210, 2262);
            ctx.lineTo(x + 210, 2262);
            ctx.stroke();
          }
          centerTextAt(ctx, x, signLabels[ci], 2318, '40px ' + FONT, '#55607A');
        }

        /* पाद-पंक्ति: तिथियाँ + अद्वितीय प्रमाणपत्र ID */
        var foot = 'Module completed: ' + formatDate(certRec.completionDate) +
          '   ·   Issue date: ' + formatDate(certRec.issueDate) +
          '   ·   Issue year: ' + certRec.year +
          '   ·   Certificate ID: ' + certRec.certId;
        centerText(ctx, foot, 2372, '38px ' + FONT, '#55607A');
        resolve(canvas);
      }

      /* चित्र लोड करें (लोगो स्थानीय; हस्ताक्षर केवल अधिकृत हो तो) */
      var logo = new Image();
      var signImg = null;
      var pending = 1;
      if (signatory && signatory.image) {
        pending = 2;
        signImg = new Image();
        signImg.onload = signImg.onerror = function () { pending--; if (!pending) drawAll(logo, signImg); };
        signImg.src = signatory.image;
      }
      logo.onload = logo.onerror = function () { pending--; if (!pending) drawAll(logo, signImg); };
      logo.src = 'assets/logo.png';
    });
  }

  function teacherNameFor(p) {
    var name = '';
    (data.teachers || []).forEach(function (t) { if (t.id === p.teacherId) name = t.name; });
    if (!name) {
      var idn = identityOf(p);
      name = idn.verifiedByName || '—';
    }
    return name;
  }

  function centreAdminNameFor(p) {
    var idn = identityOf(p);
    return idn.reviewedBy || (data.settings && data.settings.labName) || 'केंद्र व्यवस्थापक';
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function centerText(ctx, text, y, font, color) {
    centerTextAt(ctx, ctx.canvas.width / 2, text, y, font, color);
  }

  function centerTextAt(ctx, x, text, y, font, color) {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, x, y);
  }

  function centerSpaced(ctx, text, y, font, color, spacing) {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    var total = 0, i;
    for (i = 0; i < text.length; i++) total += ctx.measureText(text[i]).width + spacing;
    total -= spacing;
    var x = (ctx.canvas.width - total) / 2;
    for (i = 0; i < text.length; i++) {
      ctx.fillText(text[i], x, y);
      x += ctx.measureText(text[i]).width + spacing;
    }
    ctx.textAlign = 'center';
  }

  function wrapCenter(ctx, text, y, font, color, maxWidth, lineHeight) {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    var words = text.split(' ');
    var line = '';
    var yy = y;
    for (var i = 0; i < words.length; i++) {
      var test = line ? line + ' ' + words[i] : words[i];
      if (ctx.measureText(test).width > maxWidth && line) {
        ctx.fillText(line, ctx.canvas.width / 2, yy);
        line = words[i];
        yy += lineHeight;
      } else {
        line = test;
      }
    }
    if (line) ctx.fillText(line, ctx.canvas.width / 2, yy);
  }

  function drawSkillChips(ctx, skills, y, FONT) {
    ctx.font = '46px ' + FONT;
    var widths = skills.map(function (s) { return ctx.measureText(s).width + 60; });
    var total = widths.reduce(function (a, b) { return a + b; }, 0) + (skills.length - 1) * 24;
    var x = (ctx.canvas.width - total) / 2;
    for (var i = 0; i < skills.length; i++) {
      ctx.fillStyle = '#EAF1FB';
      roundRect(ctx, x, y, widths[i], 88, 20);
      ctx.fill();
      ctx.strokeStyle = '#1E3A8A';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = '#1E3A8A';
      ctx.font = '46px ' + FONT;
      ctx.textAlign = 'center';
      ctx.fillText(skills[i], x + widths[i] / 2, y + 58);
      x += widths[i] + 24;
    }
    ctx.textAlign = 'center';
  }

  function getProfile(id) {
    for (var i = 0; i < data.profiles.length; i++) {
      if (data.profiles[i].id === id) return data.profiles[i];
    }
    return null;
  }

  function currentProfile() {
    return state.profileId ? getProfile(state.profileId) : null;
  }

  function newId() {
    return 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1000).toString(36);
  }

  /* स्थायी छात्र ID (Permanent Student ID) — पंजीकरण पर बनती है, कभी नहीं बदलती
     प्रारूप: UJ-YY-NNNN (जैसे UJ-26-0001)
     v1.13 सुधार: क्रम गणना में प्रोफ़ाइलों के साथ जारी प्रमाणपत्र-रजिस्टर के
     छात्र ID भी गिने जाते हैं — हटाई गई परीक्षण प्रोफ़ाइल का ID दोबारा किसी
     नए बच्चे को नहीं मिल सकता (स्थायी ID की गारंटी) */
  function nextStudentId() {
    var maxSeq = 0;
    function consider(sid) {
      var m = /^UJ-(\d{2})-(\d{4})$/.exec(sid || '');
      if (m) {
        var seq = parseInt(m[2], 10);
        if (seq > maxSeq) maxSeq = seq;
      }
    }
    (data.profiles || []).forEach(function (p) { consider(p.studentId); });
    (data.certificates || []).forEach(function (c) { consider(c.studentId); });
    (data.attendance || []).forEach(function (a) { consider(a.studentId); });
    var yy = String(new Date().getFullYear()).slice(-2);
    var num = String(maxSeq + 1);
    while (num.length < 4) num = '0' + num;
    return 'UJ-' + yy + '-' + num;
  }

  /* ---------------- प्रमाणीकरण ---------------- */
  function verifyPassword(pw) {
    if (!data.settings || !data.settings.adminHash) return false;
    var h = global.UjHash.hashPassword(pw, data.settings.adminSalt);
    return h === data.settings.adminHash;
  }
  function verifyPin(pin) {
    if (!data.settings || !data.settings.pinHash) return false;
    var h = global.UjHash.hashPassword(pin, data.settings.pinSalt);
    return h === data.settings.pinHash;
  }

  function hasMaster() {
    return !!(data.settings && data.settings.masterHash);
  }

  function verifyMaster(pw) {
    if (!data.settings || !data.settings.masterHash) return false;
    var h = global.UjHash.hashPassword(pw, data.settings.masterSalt);
    return h === data.settings.masterHash;
  }

  /* मास्टर व्यवस्थापक की पहचान हमेशा उपलब्ध; पासवर्ड पहली बार
     मास्टर सेटअप स्क्रीन से बनता है (कोड में कोई पासवर्ड नहीं) */
  function ensureMasterDefault() {
    if (!data.settings || !data.settings.setupDone) return Promise.resolve();
    if (!data.settings.masterName) {
      data.settings.masterName = MASTER_DEFAULT.name;
      data.settings.masterRole = MASTER_DEFAULT.role;
      return saveSettings();
    }
    return Promise.resolve();
  }

  function masterName() {
    return (data.settings && data.settings.masterName) || MASTER_DEFAULT.name;
  }

  /* व्यवस्थापक/शिक्षक प्रमाणीकरण (केवल स्थानीय, ऑफ़लाइन) */
  function verifyAdminCredentials(username, password) {
    if (data.settings && data.settings.adminHash) {
      var h = global.UjHash.hashPassword(password, data.settings.adminSalt);
      if (h === data.settings.adminHash) return { ok: true, name: (username || 'व्यवस्थापक'), account: 'primary' };
    }
    var u = String(username || '').trim().toLowerCase();
    if (!u) return { ok: false };
    for (var i = 0; i < (data.admins || []).length; i++) {
      var acc = data.admins[i];
      if (!acc.active || acc.username.toLowerCase() !== u) continue;
      if (global.UjHash.hashPassword(password, acc.salt) === acc.passwordHash) {
        return { ok: true, name: acc.name, account: acc.id };
      }
    }
    return { ok: false };
  }

  function verifyTeacherCredentials(username, password) {
    var u = String(username || '').trim().toLowerCase();
    if (!u) return { ok: false };
    for (var i = 0; i < (data.teachers || []).length; i++) {
      var t = data.teachers[i];
      if (!t.active || String(t.username).toLowerCase() !== u) continue;
      if (global.UjHash.hashPassword(password, t.salt) === t.passwordHash) {
        return { ok: true, teacher: t };
      }
    }
    return { ok: false };
  }

  function askPin(title, onOk) {
    openModal(
      '<h3>' + esc(title || 'फैसिलिटेटर PIN डालें') + '</h3>' +
      '<p class="muted">यह काम केवल शिक्षक / व्यवस्थापक के लिए है।</p>' +
      '<input type="password" inputmode="numeric" id="pinInput" class="field" placeholder="PIN">' +
      '<div class="modal-actions">' +
        '<button class="btn btn-ghost" id="pinCancel">रद्द करें</button>' +
        '<button class="btn btn-primary" id="pinOk">ठीक है</button>' +
      '</div>'
    );
    var done = function () {
      var v = $('pinInput').value.trim();
      if (verifyPin(v)) {
        state.facUnlocked = true;
        closeModal();
        onOk();
      } else {
        toast('PIN गलत है। दोबारा कोशिश करें।', 'err');
        $('pinInput').value = '';
        $('pinInput').focus();
      }
    };
    $('pinOk').onclick = done;
    $('pinCancel').onclick = closeModal;
    $('pinInput').onkeydown = function (e) { if (e.key === 'Enter') done(); };
    $('pinInput').focus();
  }

  function withFacilitator(title, fn) {
    if (state.facUnlocked) { fn(); return; }
    askPin(title, fn);
  }

  /* ---------------- प्रगति ---------------- */
  function ensureProgress(profile, moduleId) {
    if (!profile.progress) profile.progress = {};
    if (!profile.progress[moduleId]) {
      profile.progress[moduleId] = { steps: {}, activities: {}, completed: false, completedAt: null };
    }
    return profile.progress[moduleId];
  }

  function recordStep(moduleId, stepIndex) {
    var p = currentProfile();
    if (!p) return;
    ensureProgress(p, moduleId).steps[stepIndex] = true;
    p.lastModule = moduleId;
    p.lastStep = stepIndex;
    p.updatedAt = Date.now();
    saveProfiles();
  }

  function recordActivity(moduleId, activityId, milestone) {
    var p = currentProfile();
    if (!p) return;
    var pr = ensureProgress(p, moduleId);
    if (!pr.activities[activityId]) pr.activities[activityId] = Date.now();
    p.updatedAt = Date.now();
    /* कौशल रिकॉर्ड — गतिविधि प्रमाण से COMPLETED (सत्यापन शिक्षक करेगा) */
    var S = global.Skills;
    if (S && S.ACTIVITY_SKILL_MAP[activityId]) {
      S.ACTIVITY_SKILL_MAP[activityId].forEach(function (skillId) {
        var rec = S.skillRecord(p, skillId);
        if (rec.status !== 'VERIFIED') {
          var r = S.setSkillStatus(p, skillId, 'COMPLETED', {
            role: 'System', id: 'system', sessionRef: 'activity:' + activityId,
            observation: 'गतिविधि पूर्ण: ' + activityId
          });
          if (r.ok) {
            S.pushAudit(data, {
              action: 'skill_status_change', studentId: p.studentId || p.id,
              moduleId: moduleId, skillId: skillId,
              actorId: 'system', actorRole: 'System',
              prevStatus: r.prev, newStatus: r.now,
              observation: 'गतिविधि ' + activityId + ' पूर्ण'
            });
          }
        }
      });
    }
    /* मॉड्यूल पूर्णता — कौशल-रिकॉर्ड से व्युत्पन्न */
    if (S) {
      var derived = S.deriveModuleCompletion(p, moduleId);
      if (derived && !pr.completed) {
        pr.completed = true;
        pr.completedAt = Date.now();
      }
    }
    saveProfiles();
    if (milestone) grantMilestone(milestone);
  }

  function grantMilestone(key) {
    var p = currentProfile();
    if (!p || !key || !C.milestones[key]) return false;
    if (!p.milestones) p.milestones = {};
    if (p.milestones[key]) return false;
    p.milestones[key] = Date.now();
    p.updatedAt = Date.now();
    saveProfiles();
    toast('नया माइलस्टोन: ' + C.milestones[key].label);
    return true;
  }

  function completeModule(moduleId) {
    var p = currentProfile();
    if (!p) return;
    var pr = ensureProgress(p, moduleId);
    var wasCompleted = pr.completed;
    var mod = C.moduleById(moduleId);
    pr.completed = true;
    pr.completedAt = Date.now();
    if (mod) {
      for (var s = 0; s < mod.steps.length; s++) pr.steps[s] = true;
    }
    p.updatedAt = Date.now();
    saveProfiles();
    if (mod) {
      for (var i = 0; i < mod.steps.length; i++) {
        if (mod.steps[i].type === 'done' && mod.steps[i].milestone) {
          grantMilestone(mod.steps[i].milestone);
          break;
        }
      }
    }
    return wasCompleted;
  }

  function modulePercent(profile, mod) {
    if (!profile || !profile.progress || !profile.progress[mod.id]) return 0;
    var pr = profile.progress[mod.id];
    var total = mod.steps.length;
    var done = 0;
    for (var i = 0; i < total; i++) if (pr.steps[i]) done++;
    return Math.round((done / total) * 100);
  }

  /* ---------------- राउटिंग ---------------- */
  function go(hash) {
    if (location.hash === hash) {
      route();
    } else {
      location.hash = hash;
    }
    window.scrollTo(0, 0);
  }

  function route() {
    var h = location.hash || '#/home';
    var parts = h.replace(/^#\//, '').split('/');
    var name = parts[0] || 'home';
    closeModal();

    if (name === 'setup' && (!data.settings || !data.settings.setupDone)) return renderSetup();
    if (!data.settings || !data.settings.setupDone) {
      location.hash = '#/setup';
      return renderSetup();
    }

    switch (name) {
      case 'home': return renderHome();
      case 'profiles': return renderProfiles();
      case 'profile-form': return renderProfileForm(parts[1]);
      case 'learn': return renderLearn();
      case 'module': return renderStep(parts[1], parseInt(parts[2] || '0', 10));
      case 'achievements': return renderAchievements();
      case 'help': return renderHelp();
      case 'teacher': return global.Admin.render('teacher-view');
      case 'certificate': return renderCertificateView(parts[1]);
      case 'admin': return global.Admin.render(parts[1] || 'login', parts[2]);
      default: return renderHome();
    }
  }

  /* ================= स्क्रीन: सेटअप ================= */
  function renderSetup() {
    view().innerHTML =
      '<div class="card setup-card">' +
        '<div class="setup-mascot">' + IC('mascotWave') + '</div>' +
        '<h2>पहली बार सेटअप</h2>' +
        '<p class="muted">नमस्ते! यह Ujjawal बालमित्र है। शुरू करने से पहले व्यवस्थापक (Administrator) की जानकारी बनाएँ।</p>' +
        '<label class="field-label">लैब का नाम</label>' +
        '<input class="field" id="setLab" value="Ujjawal Computer Lab">' +
        '<label class="field-label">व्यवस्थापक पासवर्ड</label>' +
        '<input class="field" id="setPw" type="password" placeholder="कम से कम 6 अक्षर">' +
        '<label class="field-label">पासवर्ड दोबारा</label>' +
        '<input class="field" id="setPw2" type="password" placeholder="दोबारा लिखें">' +
        '<label class="field-label">फैसिलिटेटर PIN (4-6 अंक)</label>' +
        '<input class="field" id="setPin" type="password" inputmode="numeric" placeholder="जैसे 1234">' +
        '<label class="field-label">PIN दोबारा</label>' +
        '<input class="field" id="setPin2" type="password" inputmode="numeric">' +
        '<p class="note">फैसिलिटेटर PIN बच्चों की प्रोफ़ाइल बनाने/बदलने और प्रगति रीसेट करने के लिए लगता है। व्यवस्थापक पासवर्ड व्यवस्थापक पैनल खोलता है। <strong>मास्टर व्यवस्थापक: Dr Deepa Shukla</strong> — मास्टर पासवर्ड वे स्वयं "मास्टर डैशबोर्ड" टैब में पहली बार खोलने पर सेट करेंगी (पासवर्ड कहीं भी पहले से तय/लिखा हुआ नहीं है)।</p>' +
        '<button class="btn btn-primary big" id="setSave">सेटअप पूरा करें</button>' +
      '</div>';

    $('setSave').onclick = function () {
      var lab = $('setLab').value.trim() || 'Ujjawal Computer Lab';
      var pw = $('setPw').value;
      var pw2 = $('setPw2').value;
      var pin = $('setPin').value;
      var pin2 = $('setPin2').value;
      if (pw.length < 6) return toast('पासवर्ड कम से कम 6 अक्षर का रखें।', 'err');
      if (pw !== pw2) return toast('पासवर्ड मेल नहीं खाते।', 'err');
      if (!/^\d{4,6}$/.test(pin)) return toast('PIN 4 से 6 अंकों का रखें।', 'err');
      if (pin !== pin2) return toast('PIN मेल नहीं खाते।', 'err');

      var s1 = global.UjHash.makeSalt();
      var s2 = global.UjHash.makeSalt();
      data.settings = {
        setupDone: true,
        labName: lab,
        adminSalt: s1,
        adminHash: global.UjHash.hashPassword(pw, s1),
        pinSalt: s2,
        pinHash: global.UjHash.hashPassword(pin, s2),
        masterName: MASTER_DEFAULT.name,
        masterRole: MASTER_DEFAULT.role,
        createdAt: Date.now()
      };
      saveSettings().then(function () {
        toast('सेटअप पूरा हुआ। स्वागत है!');
        go('#/home');
      });
    };
  }

  /* ================= स्क्रीन: होम ================= */
  function renderHome() {
    var p = currentProfile();
    var greeting = p
      ? 'नमस्ते ' + esc(p.name) + '! Ujjawal बालमित्र की दुनिया में आपका स्वागत है।'
      : 'नमस्ते! Ujjawal बालमित्र की दुनिया में आपका स्वागत है।';

    var continueCard = '';
    if (p && p.lastModule) {
      var mod = C.moduleById(p.lastModule);
      if (mod) {
        continueCard =
          '<div class="card continue-card">' +
            '<div class="continue-icon">' + IC(mod.icon) + '</div>' +
            '<div class="grow">' +
              '<h3>जहाँ छोड़ा था, वहीं से जारी रखें</h3>' +
              '<p class="muted">' + esc(mod.title) + '</p>' +
            '</div>' +
            '<button class="btn btn-primary" data-go="#/module/' + mod.id + '/' + (p.lastStep || 0) + '">जारी रखें →</button>' +
          '</div>';
      }
    }

    view().innerHTML =
      '<section class="hero">' +
        '<div class="hero-text">' +
          '<h2>' + greeting + '</h2>' +
          '<p class="tagline">हर बच्चे का डिजिटल दोस्त।</p>' +
          '<p class="muted">कंप्यूटर की दुनिया, ज़िम्मेदार मोबाइल उपयोग और डिजिटल सुरक्षा — तीनों आसान खेलों के साथ सीखो।</p>' +
          '<div class="hero-actions">' +
            '<button class="btn btn-primary big" data-go="#/learn">सीखना शुरू करें</button>' +
            (p ? '<button class="btn btn-outline big" data-go="#/profiles">प्रोफ़ाइल बदलें</button>'
               : '<button class="btn btn-outline big" data-go="#/profiles">अपनी प्रोफ़ाइल बनाओ</button>') +
          '</div>' +
        '</div>' +
        '<div class="hero-art">' +
          '<div class="mascot">' + IC('mascot') + '</div>' +
          '<div class="float-chip chip1">' + IC('monitor') + '</div>' +
          '<div class="float-chip chip2">' + IC('phone') + '</div>' +
          '<div class="float-chip chip3">' + IC('shield') + '</div>' +
        '</div>' +
      '</section>' +
      continueCard +
      '<div class="card-grid three">' +
        moduleCardHtml(C.modules[0], p) +
        moduleCardHtml(C.modules[1], p) +
        moduleCardHtml(C.modules[2], p) +
      '</div>' +
      '<div class="info-strip">' +
        '<div class="info-item"><div class="info-icon">' + IC('shield') + '</div>' +
          '<div><strong>सुरक्षित और निजी</strong><p class="muted small">बच्चों की जानकारी केवल इसी कंप्यूटर पर रहती है।</p></div></div>' +
        '<div class="info-item"><div class="info-icon">' + IC('download') + '</div>' +
          '<div><strong>ऑफ़लाइन उपलब्ध</strong><p class="muted small">बिना इंटरनेट के भी पूरा चलता है।</p></div></div>' +
        '<div class="info-item"><div class="info-icon">' + IC('medal') + '</div>' +
          '<div><strong>सीखने के माइलस्टोन</strong><p class="muted small">कोई रैंकिंग नहीं, केवल आपकी अपनी प्रगति।</p></div></div>' +
      '</div>';

    bindGo();
  }

  function moduleCardHtml(mod, profile) {
    var pct = profile ? modulePercent(profile, mod) : 0;
    return '<div class="module-card" style="--accent:' + mod.color + '" data-go="#/module/' + mod.id + '/0">' +
      '<div class="module-icon">' + IC(mod.icon) + '</div>' +
      '<h3>' + esc(mod.title) + '</h3>' +
      '<p class="muted small">' + esc(mod.tagline) + '</p>' +
      '<div class="progress"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
      '<div class="module-foot"><span class="small muted">' + pct + '% पूरा</span>' +
      '<span class="go-arrow">' + IC('next') + '</span></div>' +
    '</div>';
  }

  function bindGo() {
    var nodes = document.querySelectorAll('[data-go]');
    Array.prototype.forEach.call(nodes, function (n) {
      n.addEventListener('click', function (e) {
        e.stopPropagation();
        go(n.getAttribute('data-go'));
      });
    });
  }

  /* ================= स्क्रीन: प्रोफ़ाइल ================= */
  function renderProfiles() {
    var list = data.profiles.filter(function (p) { return p.active !== false; });
    var cards = list.map(function (p) {
      var dream = dreamOf(p.dream);
      var age = ageOfProfile(p);
      return '<div class="profile-card" data-open="' + esc(p.id) + '">' +
        avatarHtml(p, 'big') +
        '<h3>' + esc(p.name) + '</h3>' +
        '<p class="small muted">छात्र ID: ' + esc(p.studentId || '—') + '</p>' +
        '<p class="muted small">' + esc(classLabel(p.className) || 'कक्षा दर्ज नहीं') +
          (age ? ' · उम्र: ' + esc(formatAge(age)) : '') + '</p>' +
        '<p class="muted small">' + (dream ? esc(dream.label) + ' बनना चाहते/चाहती हैं' : 'सपना अभी चुनना बाकी है') + '</p>' +
        '<button class="btn btn-primary">इस प्रोफ़ाइल से सीखें</button>' +
      '</div>';
    }).join('');

    view().innerHTML =
      '<div class="page-head">' +
        '<h2>कौन सीखना चाहता है?</h2>' +
        '<p class="muted">अपनी प्रोफ़ाइल चुनो या नई बनाओ। नई प्रोफ़ाइल बनाने के लिए शिक्षक की अनुमति चाहिए।</p>' +
      '</div>' +
      '<div class="profile-grid">' + cards +
        '<div class="profile-card add" id="addProfile">' +
          '<div class="add-circle">' + IC('mascotWave') + '</div>' +
          '<h3>नई प्रोफ़ाइल</h3>' +
          '<p class="muted small">शिक्षक की अनुमति से</p>' +
        '</div>' +
      '</div>' +
      '<div class="row-actions">' +
        '<button class="btn btn-ghost" data-go="#/home">' + IC('back') + ' होम</button>' +
      '</div>';

    bindGo();
    Array.prototype.forEach.call(document.querySelectorAll('[data-open]'), function (n) {
      n.addEventListener('click', function () {
        state.profileId = n.getAttribute('data-open');
        var p = currentProfile();
        if (p && p.lastModule) {
          go('#/module/' + p.lastModule + '/' + (p.lastStep || 0));
        } else {
          go('#/learn');
        }
      });
    });
    $('addProfile').addEventListener('click', function () {
      withFacilitator('नई प्रोफ़ाइल बनाने के लिए PIN डालें', function () {
        go('#/profile-form/new');
      });
    });
  }

  function dreamOf(id) {
    for (var i = 0; i < C.dreams.length; i++) if (C.dreams[i].id === id) return C.dreams[i];
    return null;
  }

  /* ============ नियम संस्करण और सहमति ============ */
  var TERMS_VERSION = 'v1.0 (23-12-2026)';
  var RELATIONSHIPS = ['पिता', 'माता', 'अभिभावक', 'बड़ा भाई/बहन', 'शिक्षक/व्यवस्थापक', 'अन्य'];

  /* मास्टर व्यवस्थापक की पहचान (डिफ़ॉल्ट) — पासवर्ड कभी कोड में नहीं होता;
     पहली बार मास्टर डैशबोर्ड खोलने पर Dr Deepa Shukla स्वयं पासवर्ड सेट करती हैं */
  var MASTER_DEFAULT = { name: 'Dr Deepa Shukla', role: 'Master Administrator' };

  function classList() {
    var out = [];
    for (var i = 1; i <= 12; i++) out.push(String(i));
    return out;
  }

  function classLabel(c) {
    return c ? 'कक्षा ' + c : '';
  }

  function consentOf(p) {
    return (p && p.consent) ? p.consent : {};
  }

  /* फ़ोटो तभी दिखे जब मान्य फ़ोटो-सहमति दर्ज हो */
  function photoAllowed(p) {
    return !!(p && p.photo && p.consent && p.consent.photoConsent === true);
  }

  /* ============ आयु गणना (जन्मतिथि से, स्वतः) ============ */
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  /* पूर्ण वर्ष, महीने और दिन — जन्मदिन और लीप वर्ष सहित सही गणना
     (महीने के अंत और 29 फ़रवरी के जन्मदिन पर भी दिन कभी ऋणात्मक नहीं होते) */
  function daysInMonth(y, m) {
    return new Date(y, m + 1, 0).getDate();
  }

  function clampDate(y, m, d) {
    return new Date(y, m, Math.min(d, daysInMonth(y, m)));
  }

  function calcAge(dob, now) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dob || ''));
    if (!m) return null;
    var y = parseInt(m[1], 10), mo = parseInt(m[2], 10), d = parseInt(m[3], 10);
    var born = new Date(y, mo - 1, d);
    if (born.getFullYear() !== y || born.getMonth() !== mo - 1 || born.getDate() !== d) return null;
    var t = now ? new Date(now) : new Date();
    var today = new Date(t.getFullYear(), t.getMonth(), t.getDate());
    if (born.getTime() > today.getTime()) return null;

    /* पूर्ण वर्ष */
    var years = today.getFullYear() - born.getFullYear();
    var anniv = clampDate(today.getFullYear(), born.getMonth(), born.getDate());
    if (anniv.getTime() > today.getTime()) years -= 1;

    /* पिछले जन्मदिन से महीने और दिन */
    var cursor = clampDate(born.getFullYear() + years, born.getMonth(), born.getDate());
    var months = 0;
    for (var i = 0; i < 12; i++) {
      var next = clampDate(born.getFullYear() + years, born.getMonth() + months + 1, born.getDate());
      if (next.getTime() <= today.getTime()) {
        months += 1;
        cursor = next;
      } else {
        break;
      }
    }
    var days = Math.round((today.getTime() - cursor.getTime()) / 86400000);
    return { years: years, months: months, days: days };
  }

  function formatAge(a) {
    if (!a) return '—';
    return a.years + ' वर्ष, ' + a.months + ' महीने';
  }

  function formatAgeFull(a) {
    if (!a) return '—';
    return a.years + ' वर्ष, ' + a.months + ' महीने, ' + a.days + ' दिन' +
      ' (Age: ' + a.years + ' years, ' + a.months + ' months, ' + a.days + ' days)';
  }

  function ageOfProfile(p) {
    return calcAge(p ? p.dob : null);
  }

  /* पहचान स्वीकृति (Identity Approval) — स्थिति सहायक
     नोट: पहचान दस्तावेज़ का कोई नंबर/चित्र कहीं संग्रहित नहीं होता —
     शिक्षक केवल भौतिक जाँच की पुष्टि दर्ज करता है। */
  function identityOf(p) {
    return (p && p.identity) ? p.identity : { status: 'pending', stage: 'none', history: [] };
  }

  function identityStatus(p) {
    var idn = identityOf(p);
    if (idn.status === 'approved') {
      return { key: 'approved', label: 'Approved', hindi: 'स्वीकृत', tick: true };
    }
    if (idn.status === 'revoked') {
      return { key: 'revoked', label: 'Revoked', hindi: 'रद्द', tick: false };
    }
    if (idn.status === 'not_approved') {
      return { key: 'not_approved', label: 'Not Approved', hindi: 'अस्वीकृत', tick: false };
    }
    if (idn.stage === 'verified') {
      return { key: 'pending_approval', label: 'Pending Approval', hindi: 'स्वीकृति बाकी', tick: false };
    }
    return { key: 'pending_verification', label: 'Pending Verification', hindi: 'सत्यापन बाकी', tick: false };
  }

  function avatarHtml(p, size) {
    if (photoAllowed(p)) {
      return '<div class="avatar ' + (size || '') + '"><img src="' + p.photo + '" alt="' + esc(p.name) + '"></div>';
    }
    var d = dreamOf(p.dream);
    return '<div class="avatar placeholder ' + (size || '') + '">' +
      '<div class="avatar-icon">' + IC(d ? d.icon : 'mascot') + '</div></div>';
  }

  function renderProfileForm(id) {
    var isNew = id === 'new' || !getProfile(id);
    var p = isNew
      ? { id: null, name: '', photo: null, dream: null, className: '', school: '', dob: '', consent: {} }
      : getProfile(id);
    var cons = consentOf(p);

    var dreamCards = C.dreams.map(function (d) {
      return '<button type="button" class="dream-card' + (p.dream === d.id ? ' picked' : '') + '" data-dream="' + d.id + '">' +
        '<div class="dream-icon">' + IC(d.icon) + '</div><span>' + esc(d.label) + '</span></button>';
    }).join('');

    var classOpts = '<option value="">— कक्षा चुनें —</option>' + classList().map(function (c) {
      return '<option value="' + c + '"' + (String(p.className) === c ? ' selected' : '') + '>' + classLabel(c) + '</option>';
    }).join('');

    var relOpts = '<option value="">— संबंध चुनें —</option>' + RELATIONSHIPS.map(function (r) {
      return '<option value="' + esc(r) + '"' + (cons.relationship === r ? ' selected' : '') + '>' + esc(r) + '</option>';
    }).join('');

    var hasPhotoConsent = cons.photoConsent === true;

    view().innerHTML =
      '<div class="card form-card">' +
        '<h2>' + (isNew ? 'नई प्रोफ़ाइल बनाओ' : 'प्रोफ़ाइल बदलो') + '</h2>' +
        '<p class="muted">यह काम शिक्षक / व्यवस्थापक की देखरेख में करें।</p>' +

        '<label class="field-label">1. बच्चे का नाम <span class="req">*</span></label>' +
        '<input class="field" id="pfName" value="' + esc(p.name) + '" placeholder="जैसे: आरव">' +

        '<label class="field-label">2. कक्षा (Class / Kaksha) <span class="req">*</span></label>' +
        '<select class="field" id="pfClass">' + classOpts + '</select>' +

        '<label class="field-label">3. स्कूल का नाम (School Name) <span class="req">*</span></label>' +
        '<input class="field" id="pfSchool" value="' + esc(p.school || '') + '" placeholder="जैसे: उज्ज्वल प्राथमिक विद्यालय">' +

        '<label class="field-label">4. जन्मतिथि (Date of Birth) <span class="req">*</span></label>' +
        '<input class="field" type="date" id="pfDob" value="' + esc(p.dob || '') + '" max="' + todayISO() + '" min="1900-01-01">' +
        '<div class="age-box" id="pfAgeBox">' + ageBoxHtml(p) + '</div>' +
        '<p class="note">आयु जन्मतिथि से अपने आप निकाली जाती है — बच्चे से उम्र अलग से नहीं पूछी जाती। भविष्य की तारीख नहीं दी जा सकती।</p>' +

        '<label class="field-label">5. मेरा सपना (क्या बनना चाहते हैं?)</label>' +
        '<div class="dream-grid" id="dreamGrid">' + dreamCards + '</div>' +

        '<h3 class="section-title">जानकारी क्यों माँगी जाती है?</h3>' +
        '<details class="policy-box"><summary>किस जानकारी का क्या उपयोग है?</summary>' +
          '<ul class="point-list compact">' +
            '<li><strong>नाम:</strong> बच्चे को उसकी अपनी प्रोफ़ाइल और प्रगति दिखाने के लिए।</li>' +
            '<li><strong>कक्षा:</strong> उम्र के अनुसार सही पाठ और कक्षा-वार प्रगति देखने के लिए।</li>' +
            '<li><strong>स्कूल का नाम:</strong> लैब के रिकॉर्ड और पहचान के लिए।</li>' +
            '<li><strong>जन्मतिथि:</strong> केवल आयु स्वतः निकालने के लिए (आयु अलग से नहीं पूछी जाती)।</li>' +
            '<li><strong>फ़ोटो:</strong> केवल तभी जब अभिभावक की अनुमति हो — केवल इसी ऐप में।</li>' +
            '<li><strong>सपना:</strong> बच्चे की रुचि दिखाने और उत्साह बढ़ाने के लिए।</li>' +
          '</ul>' +
          '<p class="small muted">केवल शैक्षिक कार्यक्रम के लिए ज़रूरी जानकारी ही ली जाती है। कोई जानकारी इंटरनेट पर नहीं भेजी जाती।</p>' +
        '</details>' +

        '<h3 class="section-title">नियम एवं शर्तें, गोपनीयता और बाल-सुरक्षा</h3>' +
        '<details class="policy-box"><summary>नियम एवं शर्तें (Terms &amp; Conditions) — पढ़ने के लिए दबाएँ</summary>' +
          '<p>1. यह ऐप Ujjawal Computer Lab के शैक्षिक उपयोग के लिए है।</p>' +
          '<p>2. प्रोफ़ाइल बनाना और बदलना केवल शिक्षक / व्यवस्थापक की देखरेख में होगा।</p>' +
          '<p>3. ऐप कभी बच्चों से असली पासवर्ड या OTP नहीं माँगता।</p>' +
          '<p>4. रिकॉर्ड केवल लैब के कंप्यूटर पर सुरक्षित रहेंगे; इन्हें सार्वजनिक नहीं किया जाएगा।</p>' +
          '<p>5. सेवा बंद करने या रिकॉर्ड हटाने का अनुरोध व्यवस्थापक से किया जा सकता है।</p>' +
        '</details>' +
        '<details class="policy-box"><summary>गोपनीयता नीति (Privacy Notice) — पढ़ने के लिए दबाएँ</summary>' +
          '<p>1. सभी जानकारी (नाम, कक्षा, स्कूल, जन्मतिथि, फ़ोटो, सपना) इसी कंप्यूटर/ब्राउज़र में रहती है।</p>' +
          '<p>2. कोई डेटा किसी सर्वर, क्लाउड या सार्वजनिक वेबसाइट पर नहीं जाता।</p>' +
          '<p>3. किसी बच्चे का व्यक्तिगत विवरण किसी सार्वजनिक लिंक से उपलब्ध नहीं होता।</p>' +
          '<p>4. अभिभावक चाहें तो किसी भी समय फ़ोटो-सहमति वापस ले सकते हैं — फ़ोटो तुरंत दिखनी बंद हो जाएगी।</p>' +
          '<p>5. रिकॉर्ड देखना, सुधारना, निर्यात करना और हटाना व्यवस्थापक पैनल से संभव है।</p>' +
        '</details>' +
        '<details class="policy-box"><summary>बाल-सुरक्षा एवं डेटा उपयोग नीति (Child Safety &amp; Data Usage Policy)</summary>' +
          '<p>1. बच्चों की फ़ोटो का प्रचार, विज्ञापन या सामाजिक मीडिया पर उपयोग वर्जित है।</p>' +
          '<p>2. फ़ोटो और व्यक्तिगत जानकारी केवल अधिकृत शिक्षक/व्यवस्थापक को दिखती है।</p>' +
          '<p>3. ऐप बच्चों से संवाद (chat) की सुविधा नहीं देता और न ही अनजान लोगों से मिलवाता है।</p>' +
          '<p>4. कुछ भी अनुचित लगे तो बच्चा किसी भरोसेमंद वयस्क को बताए — यही ऐप सिखाता है।</p>' +
          '<p>5. डेटा केवल शैक्षिक उद्देश्य के लिए उपयोग होता है।</p>' +
        '</details>' +

        '<label class="check-row mandatory"><input type="checkbox" id="pfTerms"' + (cons.termsAccepted ? ' checked' : '') + '>' +
          '<span>मैंने नियम एवं शर्तें तथा गोपनीयता नीति पढ़ ली हैं और उन्हें स्वीकार करता/करती हूँ। ' +
          '<span class="muted small">(I have read and accept the Terms &amp; Conditions and Privacy Policy.)</span> <span class="req">*</span></span></label>' +

        '<h3 class="section-title">अभिभावक की सहमति (Parent / Guardian Consent)</h3>' +
        '<label class="field-label">अभिभावक का नाम <span class="req">*</span></label>' +
        '<input class="field" id="pfParentName" value="' + esc(cons.parentName || '') + '" placeholder="जैसे: श्रीमती सुनीता शर्मा">' +
        '<label class="field-label">बच्चे से संबंध <span class="req">*</span></label>' +
        '<select class="field" id="pfRelationship">' + relOpts + '</select>' +
        '<label class="field-label">संपर्क जानकारी (Contact — केवल आवश्यक हो तो)</label>' +
        '<input class="field" id="pfParentContact" value="' + esc(cons.parentContact || '') + '" placeholder="फ़ोन नंबर (वैकल्पिक)" maxlength="15" inputmode="tel">' +
        '<p class="note">संपर्क जानकारी वैकल्पिक है — केवल आपात स्थिति में संपर्क के लिए रखी जाती है।</p>' +
        '<label class="check-row mandatory"><input type="checkbox" id="pfParentConsent"' + (cons.parentConsent ? ' checked' : '') + '>' +
          '<span>मैं अभिभावक हूँ और मेरे बच्चे की उपरोक्त जानकारी इस ऐप में शैक्षिक उपयोग के लिए रखने की सहमति देता/देती हूँ। <span class="req">*</span></span></label>' +

        '<h3 class="section-title">7. बच्चे की फ़ोटो और फ़ोटो-अनुमति (Parent की अनुमति के बाद)</h3>' +
        '<p class="note">यह विकल्प जानबूझकर यहाँ रखा गया है — <strong>पहले ऊपर अभिभावक की सहमति दर्ज करें</strong>, फिर ही फ़ोटो की अनुमति और फ़ोटो अपलोड का विकल्प खुलेगा।</p>' +
        '<label class="check-row"><input type="checkbox" id="pfPhotoConsent"' + (hasPhotoConsent ? ' checked' : '') + '>' +
          '<span>मैं अपने बच्चे की फोटो को उज्ज्वल बालमित्र लर्निंग प्लेटफॉर्म पर दिखाने की अनुमति देता/देती हूँ। ' +
          '<span class="muted small">(I give permission for my child\'s photograph to be displayed within the Ujjawal बालमित्र learning platform.)</span></span></label>' +
        '<div class="photo-row" id="pfPhotoRow">' +
          '<div id="pfPhotoBox">' + avatarHtml({ name: p.name || 'बच्चा', photo: p.photo, dream: p.dream, consent: cons }, 'big') + '</div>' +
          '<div class="photo-actions">' +
            '<input type="file" id="pfFile" accept="image/*" class="hidden-input">' +
            '<button class="btn btn-outline" id="pfUpload">' + IC('camera') + ' फ़ोटो चुनें</button>' +
            '<button class="btn btn-ghost" id="pfRemove">' + IC('bin') + ' फ़ोटो हटाएँ</button>' +
          '</div>' +
        '</div>' +
        '<p class="note" id="pfPhotoNote">' + (hasPhotoConsent
          ? 'फ़ोटो दिखाने की अनुमति दर्ज है। फ़ोटो केवल इसी ऐप में शिक्षक/व्यवस्थापक को दिखती है।'
          : 'फ़ोटो तभी दिखाई देगी जब ऊपर "फ़ोटो-सहमति" दी जाएगी। बिना अनुमति के फ़ोटो नहीं दिखाई जाती।') + '</p>' +
        '<p class="note">फ़ोटो-अनुमति पूरी तरह वैकल्पिक है। न देने पर भी पंजीकरण और सीखना जारी रहेगा — बस फ़ोटो नहीं दिखाई जाएगी। अनुमति व्यवस्थापक पैनल से कभी भी वापस ली जा सकती है।</p>' +

        '<div class="row-actions">' +
          '<button class="btn btn-ghost" id="pfCancel">रद्द करें</button>' +
          '<button class="btn btn-primary big" id="pfSave">' + IC('save') + ' सहेजें</button>' +
        '</div>' +
      '</div>';

    var chosen = p.dream || null;
    var photoData = photoAllowed(p) ? p.photo : (p.photo && cons.photoConsent !== false ? p.photo : null);
    if (!isNew && !hasPhotoConsent) photoData = p.photo || null;

    Array.prototype.forEach.call(document.querySelectorAll('[data-dream]'), function (n) {
      n.addEventListener('click', function () {
        Array.prototype.forEach.call(document.querySelectorAll('[data-dream]'), function (m) { m.classList.remove('picked'); });
        n.classList.add('picked');
        chosen = n.getAttribute('data-dream');
      });
    });

    function refreshAge() {
      $('pfAgeBox').innerHTML = ageBoxHtml({ dob: $('pfDob').value });
    }
    $('pfDob').onchange = refreshAge;
    $('pfDob').oninput = refreshAge;

    function refreshPhotoNote() {
      var parentOk = $('pfParentConsent').checked;
      var ok = $('pfPhotoConsent').checked;
      $('pfPhotoNote').textContent = !parentOk
        ? 'पहले ऊपर अभिभावक की सहमति दर्ज करें — उसके बिना फ़ोटो की अनुमति नहीं दी जा सकती।'
        : (ok
          ? 'फ़ोटो दिखाने की अनुमति दर्ज है। फ़ोटो केवल इसी ऐप में शिक्षक/व्यवस्थापक को दिखती है।'
          : 'फ़ोटो दिखाई नहीं देगी (अनुमति नहीं)। पंजीकरण और सीखना फिर भी जारी रहेगा।');
    }
    $('pfPhotoConsent').onchange = function () {
      refreshPhotoNote();
      if (!$('pfPhotoConsent').checked) {
        photoData = null;
        $('pfPhotoBox').innerHTML = avatarHtml({ name: 'बच्चा', photo: null, dream: chosen, consent: {} }, 'big');
      }
    };
    $('pfParentConsent').onchange = function () {
      if (!$('pfParentConsent').checked && $('pfPhotoConsent').checked) {
        $('pfPhotoConsent').checked = false;
        photoData = null;
        $('pfPhotoBox').innerHTML = avatarHtml({ name: 'बच्चा', photo: null, dream: chosen, consent: {} }, 'big');
      }
      refreshPhotoNote();
    };
    refreshPhotoNote();

    $('pfUpload').onclick = function () {
      if (!$('pfParentConsent').checked) {
        return toast('पहले अभिभावक की सहमति दर्ज करें, फिर फ़ोटो जोड़ें।', 'err');
      }
      if (!$('pfPhotoConsent').checked) {
        return toast('फ़ोटो जोड़ने से पहले अभिभावक की फ़ोटो-अनुमति चुनें।', 'err');
      }
      $('pfFile').click();
    };
    $('pfFile').onchange = function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      if (file.size > 8 * 1024 * 1024) return toast('फ़ोटो बहुत बड़ी है। 8 MB से छोटी फ़ोटो चुनें।', 'err');
      resizeImage(file, 360).then(function (url) {
        photoData = url;
        $('pfPhotoBox').innerHTML = '<div class="avatar big"><img src="' + url + '" alt="फ़ोटो"></div>';
      }).catch(function () {
        toast('फ़ोटो नहीं खुल सकी। दूसरी फ़ोटो चुनें।', 'err');
      });
    };
    $('pfRemove').onclick = function () {
      photoData = null;
      $('pfPhotoBox').innerHTML = avatarHtml({ name: 'बच्चा', photo: null, dream: chosen, consent: {} }, 'big');
    };

    $('pfCancel').onclick = function () { go(isNew ? '#/profiles' : '#/learn'); };

    $('pfSave').onclick = function () {
      var name = $('pfName').value.trim();
      var className = $('pfClass').value;
      var school = $('pfSchool').value.trim();
      var dob = $('pfDob').value;
      var parentName = $('pfParentName').value.trim();
      var parentContact = $('pfParentContact').value.trim();
      var relationship = $('pfRelationship').value;
      var termsOk = $('pfTerms').checked;
      var parentOk = $('pfParentConsent').checked;
      var photoOk = $('pfPhotoConsent').checked && parentOk;

      if (name.length < 2) return toast('कृपया बच्चे का नाम लिखें।', 'err');
      if (!className) return toast('कृपया कक्षा चुनें।', 'err');
      if (school.length < 2) return toast('कृपया स्कूल का नाम लिखें।', 'err');
      if (!dob) return toast('कृपया जन्मतिथि चुनें।', 'err');
      if (!calcAge(dob)) return toast('जन्मतिथि सही नहीं है। आज या उससे पहले की तारीख चुनें।', 'err');
      if (!termsOk) return toast('आगे बढ़ने के लिए नियम एवं शर्तें और गोपनीयता नीति स्वीकार करना ज़रूरी है।', 'err');
      if (parentName.length < 2) return toast('कृपया अभिभावक का नाम लिखें।', 'err');
      if (!relationship) return toast('कृपया बच्चे से संबंध चुनें।', 'err');
      if (!parentOk) return toast('अभिभावक की सहमति ज़रूरी है।', 'err');

      /* v1.13 सुधार: दुर्घटनावश दोहरा पंजीकरण रोकें — वही नाम + जन्मतिथि + स्कूल
         पहले से मौजूद हो तो नया पंजीकरण नहीं बनता (समान नाम वाले अलग बच्चे
         इससे अवरुद्ध नहीं होते, क्योंकि जन्मतिथि और स्कूल भी मेल खाने चाहिए) */
      var dup = (data.profiles || []).filter(function (x) {
        return x.active !== false &&
          String(x.name || '').trim() === name &&
          String(x.dob || '') === dob &&
          String(x.school || '').trim() === school;
      })[0];
      if (isNew && dup) {
        return toast('इसी नाम, जन्मतिथि और स्कूल की प्रोफ़ाइल पहले से है (छात्र ID: ' +
          (dup.studentId || '—') + ')। दोहरा पंजीकरण नहीं बनाया गया।', 'err');
      }

      if (!photoOk) photoData = null;

      var prev = isNew ? null : p;
      var prevCons = prev ? consentOf(prev) : {};
      var consentRecord = {
        termsAccepted: true,
        termsVersion: TERMS_VERSION,
        acceptedAt: prevCons.acceptedAt || Date.now(),
        updatedAt: Date.now(),
        parentName: parentName,
        relationship: relationship,
        parentContact: parentContact,
        parentConsent: true,
        photoConsent: photoOk,
        photoConsentAt: photoOk ? (prevCons.photoConsentAt || Date.now()) : null,
        photoConsentWithdrawnAt: photoOk ? null : (prevCons.photoConsent === true ? Date.now() : (prevCons.photoConsentWithdrawnAt || null))
      };

      if (isNew) {
        var np = {
          id: newId(),
          studentId: nextStudentId(),
          name: name,
          className: className,
          school: school,
          dob: dob,
          photo: photoData,
          dream: chosen,
          consent: consentRecord,
          active: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          milestones: {},
          progress: {}
        };
        data.profiles.push(np);
        state.profileId = np.id;
        saveProfiles().then(function () {
          toast('प्रोफ़ाइल बन गई। स्वागत है ' + name + '!');
          go('#/learn');
        });
      } else {
        p.name = name;
        p.className = className;
        p.school = school;
        p.dob = dob;
        p.photo = photoData;
        p.dream = chosen;
        p.consent = consentRecord;
        p.updatedAt = Date.now();
        saveProfiles().then(function () {
          toast('प्रोफ़ाइल सहेज दी गई।');
          go('#/learn');
        });
      }
    };
  }

  /* प्रमाणपत्र — पहचान स्वीकृति से अलग; मास्टर सेटिंग से अनिवार्य किया जा सकता है
     हर अध्याय का अलग प्रमाणपत्र (A4 लैंडस्केप, प्रिंट/PDF) */
  function certModuleCode(moduleId) {
    /* v1.9 audit सुधार: Mobile Handling = MH (पुराने RM रिकॉर्ड यथावत) */
    return moduleId === 'computer' ? 'CB' : (moduleId === 'mobile' ? 'MH' : 'DS');
  }

  /* पुनः-जारीकरण — केवल मास्टर, स्पष्ट कारण सहित; पुराना रिकॉर्ड 'superseded' */
  function reissueCertificate(p, mod, reason) {
    if (state.teacherId) return null;
    var elig = checkEligibility(p, mod.id);
    if (!elig.eligible) return null;
    if (!data.certificates) data.certificates = [];
    var code = certModuleCode(mod.id);
    var year = new Date().getFullYear();
    var maxSeq = 0;
    data.certificates.forEach(function (c) {
      if (c.moduleCode === code && c.year === year && c.seq > maxSeq) maxSeq = c.seq;
    });
    var next = maxSeq + 1;
    function fmtSeq(n) { var s = String(n); while (s.length < 4) s = '0' + s; return s; }
    while (data.certificates.some(function (c) {
      return c.certId === 'UJ-' + code + '-' + year + '-' + fmtSeq(next);
    })) { next++; }
    var idn = identityOf(p);
    var rec = {
      certId: 'UJ-' + code + '-' + year + '-' + fmtSeq(next),
      childId: p.id,
      studentId: p.studentId || '',
      childName: p.name,
      moduleId: mod.id,
      moduleCode: code,
      moduleName: mod.titleEn || mod.title,
      year: year,
      seq: next,
      completionDate: (p.progress && p.progress[mod.id] && p.progress[mod.id].completedAt) || Date.now(),
      issueDate: Date.now(),
      approverId: state.adminId || 'primary',
      approverName: masterName(),
      status: 'reissued',
      reissueReason: reason || ''
    };
    data.certificates.push(rec);
    saveCertificates();
    return rec;
  }

  /* पात्रता — केवल केंद्रीय इंजन से (UI-फ़्लैग/module-flag पर भरोसा नहीं) */
  function checkEligibility(p, moduleId) {
    var S = global.Skills;
    return S.evaluateEligibility({
      profile: p,
      moduleId: moduleId,
      settings: data.settings,
      teachers: data.teachers || []
    });
  }

  /* प्रमाणपत्र जारी करने का रजिस्टर — अद्वितीय ID, कोई डुप्लिकेट नहीं
     प्रारूप: UJ-<मॉड्यूल कोड>-<वर्ष>-<क्रम>  जैसे UJ-CB-2026-0001 */
  function saveCertificates() {
    return Store.set('certificates', data.certificates || []);
  }

  function saveSkillConfig() {
    return Store.set('skillConfig', data.skillConfig || {});
  }

  function saveAuditLog() {
    return Store.set('auditLog', data.auditLog || []);
  }

  function saveClassSessions() {
    return Store.set('classSessions', data.classSessions || []);
  }

  function saveAttendance() {
    return Store.set('attendance', data.attendance || []);
  }

  function saveFollowups() {
    return Store.set('followups', data.followups || []);
  }

  /* ============ उपस्थिति डेटा सुरक्षित माइग्रेशन (Phase 3) ============
     - नामांकन-तिथि (enrolledAt) डिफ़ॉल्ट: प्रोफ़ाइल निर्माण तिथि
     - पुराना डेटा अपरिवर्तित; दोहराने-योग्य (idempotent)
     - कोई उपस्थिति स्वतः नहीं बनती; कोई इतिहास नहीं मिटता */
  function migrateAttendanceData() {
    var changed = false;
    data.profiles.forEach(function (p) {
      if (typeof p.enrolledAt === 'undefined') {
        p.enrolledAt = p.createdAt || Date.now();
        changed = true;
      }
    });
    return changed ? saveProfiles() : Promise.resolve();
  }

  /* ============ कौशल डेटा सुरक्षित माइग्रेशन (Phase 1) ============
     - मौजूदा गतिविधि-प्रगति को कौशलों से जोड़ा जाता है
     - पुरानी गतिविधि पूर्ण हो तो कौशल = COMPLETED (प्रमाण के आधार पर)
     - कभी भी स्वतः VERIFIED नहीं — जहाँ शिक्षक-सत्यापन का प्रमाण नहीं,
       वहाँ कौशल "सत्यापन बाकी" चिह्नित रहता है
     - कुछ मिटाया नहीं जाता; दोहराने योग्य (idempotent) */
  /* कौशल रजिस्टर कॉन्फ़िगरेशन — केवल नाम/अनिवार्यता/सक्रियता बदलती है,
     Skill IDs कभी नहीं बदलते (स्थायी) */
  function applySkillConfig() {
    var S = global.Skills;
    var cfg = data.skillConfig || {};
    S.REGISTRY.forEach(function (sk) {
      var c = cfg[sk.id];
      if (!c) return;
      if (c.name) sk.name = c.name;
      if (typeof c.mandatory === 'boolean') sk.mandatory = c.mandatory;
      if (typeof c.active === 'boolean') sk.active = c.active;
      if (c.objective) sk.objective = c.objective;
    });
  }

  function migrateSkillData() {
    var changed = false;
    var S = global.Skills;
    data.profiles.forEach(function (p) {
      /* पुराने रिकॉर्ड की तारीख़ें (गतिविधि प्रमाण) */
      var activityDates = {};
      Object.keys(p.progress || {}).forEach(function (mid) {
        var acts = (p.progress[mid] || {}).activities || {};
        Object.keys(acts).forEach(function (aid) {
          var ts = acts[aid];
          activityDates[aid] = typeof ts === 'number' ? ts : (p.updatedAt || Date.now());
        });
      });
      Object.keys(S.ACTIVITY_SKILL_MAP).forEach(function (aid) {
        if (!activityDates[aid]) return;
        S.ACTIVITY_SKILL_MAP[aid].forEach(function (skillId) {
          var rec = S.skillRecord(p, skillId);
          if (rec.status === 'NOT_STARTED') {
            rec.status = 'COMPLETED';
            rec.learningDate = rec.learningDate || activityDates[aid];
            rec.sessionRef = rec.sessionRef || ('activity:' + aid);
            rec.requiresVerification = true;
            rec.history.push({
              at: Date.now(),
              from: 'NOT_STARTED',
              to: 'COMPLETED',
              actorId: 'migration-v1.10',
              actorRole: 'System',
              observation: 'गतिविधि रिकॉर्ड से मैप — शिक्षक सत्यापन बाकी',
              reason: 'migration'
            });
            changed = true;
          }
        });
      });
    });
    return changed ? saveProfiles() : Promise.resolve();
  }

  function issueCertificate(p, mod) {
    if (!data.certificates) data.certificates = [];
    var existing = null;
    data.certificates.forEach(function (c) {
      if (c.childId === p.id && c.moduleId === mod.id && c.status !== 'superseded') existing = c;
    });
    if (existing) return existing;
    /* स्वतंत्र अधिकार + पात्रता जाँच — जारी करने से ठीक पहले दोबारा */
    if (state.teacherId) return null;
    var elig = checkEligibility(p, mod.id);
    if (!elig.eligible) {
      global.Skills.pushAudit(data, {
        action: 'certificate_issuance_blocked', studentId: p.studentId || p.id,
        moduleId: mod.id, actorId: state.adminId || 'system', actorRole: 'System',
        reason: elig.reasons.join('; ')
      });
      saveAuditLog();
      return null;
    }
    var code = certModuleCode(mod.id);
    var year = new Date().getFullYear();
    var maxSeq = 0;
    data.certificates.forEach(function (c) {
      if (c.moduleCode === code && c.year === year && c.seq > maxSeq) maxSeq = c.seq;
    });
    var next = maxSeq + 1;
    function fmtSeq(n) {
      var s = String(n);
      while (s.length < 4) s = '0' + s;
      return s;
    }
    /* डुप्लिकेट रोकथाम: ID पहले से हो तो अगला क्रम लें */
    while (data.certificates.some(function (c) {
      return c.certId === 'UJ-' + code + '-' + year + '-' + fmtSeq(next);
    })) { next++; }
    var certId = 'UJ-' + code + '-' + year + '-' + fmtSeq(next);
    var idn = identityOf(p);
    var rec = {
      certId: certId,
      childId: p.id,
      studentId: p.studentId || '',
      childName: p.name,
      moduleId: mod.id,
      moduleCode: code,
      moduleName: mod.titleEn || mod.title,
      year: year,
      seq: next,
      completionDate: (p.progress && p.progress[mod.id] && p.progress[mod.id].completedAt) || Date.now(),
      issueDate: Date.now(),
      approverId: idn.reviewedById || (state.adminId || 'primary'),
      approverName: idn.reviewedBy || (data.settings && data.settings.labName) || 'केंद्र व्यवस्थापक',
      status: 'issued'
    };
    data.certificates.push(rec);
    saveCertificates();
    global.Skills.pushAudit(data, {
      action: 'certificate_issued', studentId: p.studentId || p.id,
      moduleId: mod.id, certId: certId,
      actorId: rec.approverId, actorRole: 'Centre Administrator',
      newStatus: 'issued', reason: 'पात्रता पूर्ण — प्रमाणपत्र जारी'
    });
    saveAuditLog();
    return rec;
  }

  function certificateGateHtml(p) {
    var needsApproval = !!(data.settings && data.settings.requireApprovalForCertificate);
    var approved = identityStatus(p).key === 'approved';
    if (needsApproval && !approved) {
      return '<div class="card empty-state">' +
        '<div class="empty-icon">' + IC('lock') + '</div>' +
        '<p class="muted"><strong>प्रमाणपत्र के लिए पहचान स्वीकृति आवश्यक है।</strong><br>' +
        'प्रोफ़ाइल स्थिति: <strong>' + esc(identityStatus(p).label) + '</strong><br>' +
        'केंद्र व्यवस्थापक से पहचान स्वीकृति के बाद प्रमाणपत्र मिलेगा।</p></div>';
    }
    return '';
  }

  function certificateCardsHtml(p) {
    var gate = certificateGateHtml(p);
    if (gate) return gate;
    var cards = C.modules.map(function (m) {
      var pr = p.progress && p.progress[m.id];
      var done = pr && pr.completed;
      return '<div class="cert-select-card' + (done ? '' : ' locked') + '">' +
        '<div class="mini-icon">' + IC(m.icon) + '</div>' +
        '<strong>' + esc(m.titleEn) + '</strong>' +
        '<span class="small muted">' + esc(m.title) + '</span>' +
        (done
          ? '<button class="btn btn-primary" data-go="#/certificate/' + m.id + '">प्रमाणपत्र देखें / प्रिंट</button>'
          : '<span class="small muted">अध्याय पूरा करने पर उपलब्ध</span>') +
      '</div>';
    }).join('');
    return '<div class="cert-select-grid">' + cards + '</div>';
  }

  /* A4 लैंडस्केप प्रमाणपत्र (Certificate) */
  function renderCertificateView(moduleId) {
    /* भूमिका अधिकार: शिक्षक आधिकारिक प्रमाणपत्र जारी/देख नहीं सकते (v1.9 सुधार) */
    if (state.teacherId) {
      view().innerHTML =
        '<div class="card empty-state">' +
          '<div class="empty-icon">' + IC('lock') + '</div>' +
          '<h2>पहुँच अस्वीकृत (Access Denied)</h2>' +
          '<p class="muted">शिक्षक आधिकारिक प्रमाणपत्र जारी या देख नहीं सकते। ' +
          'यह कार्य केवल बच्चे की अपनी प्रोफ़ाइल या व्यवस्थापक के लिए सुरक्षित है।</p>' +
          '<button class="btn btn-primary" data-go="#/teacher">शिक्षक पैनल पर वापस</button>' +
        '</div>';
      bindGo();
      return;
    }
    var p = currentProfile();
    if (!p) return go('#/profiles');
    var mod = C.moduleById(moduleId);
    if (!mod) return go('#/achievements');

    /* पहले देखें: क्या प्रमाणपत्र पहले से जारी है?
       जारी प्रमाणपत्र पुनः-डाउनलोड योग्य रहता है (नियम: जारी ID अपरिवर्तित) */
    var existingCert = null;
    (data.certificates || []).forEach(function (c) {
      if (c.childId === p.id && c.moduleId === moduleId && c.status !== 'superseded') existingCert = c;
    });

    /* नई जारीकरण हेतु केंद्रीय पात्रता इंजन — वास्तविक कौशल-रिकॉर्ड से */
    var elig = existingCert ? { eligible: true, reasons: [], detail: {} } : checkEligibility(p, moduleId);
    if (!elig.eligible) {
      var A2 = { idn: identityOf(p) };
      view().innerHTML =
        '<div class="row-actions no-print"><button class="btn btn-ghost" data-go="#/achievements">' + IC('back') + ' वापस</button></div>' +
        '<div class="card empty-state">' +
          '<div class="empty-icon">' + IC('lock') + '</div>' +
          '<h2>प्रमाणपत्र अभी पात्र नहीं है</h2>' +
          '<p class="muted">मॉड्यूल: <strong>' + esc(mod.title) + '</strong><br>' +
          'स्थिति: <strong>' + esc(identityStatus(p).label) + '</strong></p>' +
          '<ul class="point-list compact" style="text-align:left;max-width:560px;margin:12px auto">' +
            elig.reasons.map(function (r) {
              return '<li><span class="tick">' + IC('warning') + '</span>' + esc(r) + '</li>';
            }).join('') +
          '</ul>' +
          '<p class="note small">पात्रता कौशल-रिकॉर्ड से जाँची जाती है — किसी फ़्लैग या लिंक से बाईपास नहीं हो सकती।</p>' +
        '</div>';
      bindGo();
      return;
    }

    var pr = (p.progress && p.progress[moduleId]) || {};
    var A = { idn: identityOf(p) };
    var skills = [];
    mod.steps.forEach(function (s) {
      if ((s.type === 'activity' || s.type === 'practical') && s.activity) skills.push(s.activity.title);
    });

    /* शिक्षक का नाम */
    var teacherName = '';
    (data.teachers || []).forEach(function (t) { if (t.id === p.teacherId) teacherName = t.name; });
    if (!teacherName && A.idn.verifiedByName) teacherName = A.idn.verifiedByName;

    /* केंद्र व्यवस्थापक का नाम */
    var centreAdminName = A.idn.reviewedBy || (data.settings && data.settings.labName) || 'केंद्र व्यवस्थापक';

    /* अध्यक्ष/Chairperson — केवल स्पष्ट रूप से अधिकृत हस्ताक्षर (काल्पनिक नहीं) */
    var signatory = null;
    (data.signatories || []).forEach(function (sg) {
      if (!sg.approved || signatory) return;
      if (/chairperson|president|अध्यक्ष|अध्यक्षा/i.test(sg.designation || '')) signatory = sg;
    });
    if (!signatory) {
      (data.signatories || []).forEach(function (sg) {
        if (sg.approved && !signatory) signatory = sg;
      });
    }

    var completedAt = pr.completedAt || p.updatedAt || Date.now();
    var certRec = issueCertificate(p, mod);

    view().innerHTML =
      '<div class="row-actions no-print">' +
        '<button class="btn btn-ghost" data-go="#/achievements">' + IC('back') + ' वापस</button>' +
        '<button class="btn btn-primary big" id="certPdf">' + IC('download') + ' PDF डाउनलोड करें</button>' +
        '<button class="btn btn-outline big" id="certPrint">' + IC('save') + ' प्रिंट करें (A4 लैंडस्केप)</button>' +
      '</div>' +

      '<div class="cert-sheet">' +
        '<div class="cert-border">' +
          '<div class="cert-top">' +
            '<div class="cert-logo"><img src="assets/logo.png" alt="Ujjawal"></div>' +
            '<h1 class="cert-brand">Ujjawal बालमित्र</h1>' +
            '<p class="cert-brand-hi">उज्ज्वल बालमित्र · Ujjawal Computer Lab</p>' +
            '<h2 class="cert-title">Certificate of Completion</h2>' +
            '<p class="cert-title-hi">सीखने का प्रमाणपत्र</p>' +
            '<div class="cert-module">' +
              '<div class="cert-module-en">' + esc(mod.titleEn) + '</div>' +
              '<div class="cert-module-hi">' + esc(mod.title) + '</div>' +
            '</div>' +
          '</div>' +

          '<p class="cert-presented">This certificate is presented to</p>' +
          '<h2 class="cert-name">' + esc(p.name) + '</h2>' +
          '<p class="cert-meta">Student ID: <strong>' + esc(p.studentId || '—') + '</strong>' +
            ' · Class/Kaksha: <strong>' + esc(classLabel(p.className) || '—') + '</strong>' +
            (p.school ? ' · School: <strong>' + esc(p.school) + '</strong>' : '') + '</p>' +
          '<p class="cert-statement">' +
            'in recognition of successfully completing the <strong>' + esc(mod.titleEn) + '</strong> learning module under Ujjawal बालमित्र।' +
            '<br><span class="cert-statement-hi">' +
            'Ujjawal बालमित्र के अंतर्गत <strong>' + esc(mod.title) + '</strong> सीखने का मॉड्यूल सफलतापूर्वक पूरा करने के प्रतीक स्वरूप।</span></p>' +

          '<div class="cert-skills">' +
            '<div class="cert-skills-title">Skills Developed · विकसित कौशल</div>' +
            '<div class="cert-skills-row">' +
              skills.map(function (s) { return '<span class="cert-skill">' + esc(s) + '</span>'; }).join('') +
            '</div>' +
          '</div>' +

          '<div class="cert-sign-row">' +
            '<div class="cert-sign">' +
              '<div class="cert-sign-name">' + esc(teacherName || '—') + '</div>' +
              '<div class="cert-sign-line"></div>' +
              '<div class="cert-sign-label">Teacher · शिक्षक</div>' +
            '</div>' +
            '<div class="cert-sign">' +
              '<div class="cert-sign-name">' + esc(centreAdminName) + '</div>' +
              '<div class="cert-sign-line"></div>' +
              '<div class="cert-sign-label">Centre Administrator · केंद्र व्यवस्थापक</div>' +
            '</div>' +
            '<div class="cert-sign">' +
              '<div class="cert-sign-name">' + esc(signatory ? signatory.name : (signatory === null ? 'अधिकृत हस्ताक्षर की प्रतीक्षा' : '')) + '</div>' +
              (signatory && signatory.image
                ? '<div class="cert-sign-img"><img src="' + signatory.image + '" alt="signature"></div>'
                : '<div class="cert-sign-line"></div>') +
              '<div class="cert-sign-label">' + esc(signatory ? signatory.designation : 'Chairperson/President') + ' · अध्यक्ष</div>' +
            '</div>' +
          '</div>' +

          '<div class="cert-foot">' +
            '<span>Module completed: ' + esc(formatDate(certRec.completionDate)) + '</span>' +
            '<span>Issue date: ' + esc(formatDate(certRec.issueDate)) + '</span>' +
            '<span>Issue year: ' + certRec.year + '</span>' +
            '<span>Certificate ID: ' + esc(certRec.certId) + '</span>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<p class="note small no-print">प्रमाणपत्र ID हर जारी प्रमाणपत्र के लिए अद्वितीय है (' + esc(certRec.certId) + ') और जारी-रजिस्टर में दर्ज है। ' +
        'PDF बनाना और डाउनलोड करना पूरी तरह ऑफ़लाइन काम करता है।</p>';

    bindGo();
    var printBtn = $('certPrint');
    if (printBtn) printBtn.onclick = function () { window.print(); };
    var pdfBtn = $('certPdf');
    if (pdfBtn) {
      pdfBtn.onclick = function () {
        pdfBtn.disabled = true;
        pdfBtn.textContent = 'PDF बन रहा है...';
        var sig = null;
        (data.signatories || []).forEach(function (sg) {
          if (!sg.approved || sig) return;
          if (/chairperson|president|अध्यक्ष|अध्यक्षा/i.test(sg.designation || '')) sig = sg;
        });
        drawCertificateCanvas(p, mod, certRec, sig).then(function (canvas) {
          var jpeg = canvas.toDataURL('image/jpeg', 0.93);
          var bytes = imageToBytes(jpeg);
          var pdf = buildPdf(bytes, canvas.width, canvas.height, 842, 595);
          downloadBytes(certRec.certId + '.pdf', pdf, 'application/pdf');
          pdfBtn.disabled = false;
          pdfBtn.textContent = 'PDF डाउनलोड करें';
          toast('प्रमाणपत्र PDF डाउनलोड हो गया: ' + certRec.certId + '.pdf');
        });
      };
    }
  }

  function ageBoxHtml(p) {
    var a = calcAge(p ? p.dob : null);
    if (!a) {
      return '<span class="muted small">उम्र: जन्मतिथि चुनने पर स्वतः दिखेगी (Age is calculated automatically from the date of birth).</span>';
    }
    return '<span class="age-chip">' + IC('clock') + '</span>' +
      '<span><strong>उम्र (Age):</strong> ' + esc(formatAge(a)) + ' · ' + esc(formatAgeFull(a)) + '</span>';
  }

  function resizeImage(file, maxSize) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = reject;
      reader.onload = function () {
        var img = new Image();
        img.onerror = reject;
        img.onload = function () {
          var scale = Math.min(1, maxSize / Math.max(img.width, img.height));
          var w = Math.round(img.width * scale);
          var h = Math.round(img.height * scale);
          var canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          try {
            resolve(canvas.toDataURL('image/jpeg', 0.82));
          } catch (e) {
            resolve(reader.result);
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  /* ================= स्क्रीन: सीखें ================= */
  function renderLearn() {
    var p = currentProfile();
    if (!p) {
      view().innerHTML =
        '<div class="card empty-state">' +
          '<div class="empty-icon">' + IC('mascotWave') + '</div>' +
          '<h2>पहले अपनी प्रोफ़ाइल चुनें</h2>' +
          '<p class="muted">सीखना शुरू करने के लिए अपना नाम चुनें या नई प्रोफ़ाइल बनाएँ।</p>' +
          '<button class="btn btn-primary big" data-go="#/profiles">प्रोफ़ाइल चुनें</button>' +
        '</div>';
      bindGo();
      return;
    }

    var cards = C.modules.map(function (mod) {
      var pct = modulePercent(p, mod);
      return '<div class="module-card wide" style="--accent:' + mod.color + '" data-go="#/module/' + mod.id + '/0">' +
        '<div class="module-icon">' + IC(mod.icon) + '</div>' +
        '<div class="grow">' +
          '<h3>' + esc(mod.title) + '</h3>' +
          '<p class="muted small">' + esc(mod.tagline) + '</p>' +
          '<div class="progress"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
        '</div>' +
        '<div class="module-foot"><span class="small muted">' + pct + '% पूरा</span><span class="go-arrow">' + IC('next') + '</span></div>' +
      '</div>';
    }).join('');

    var ms = Object.keys(C.milestones).map(function (key) {
      var got = p.milestones && p.milestones[key];
      return '<div class="ms-card' + (got ? ' earned' : '') + '">' +
        '<div class="ms-icon">' + IC(got ? 'medal' : 'lock') + '</div>' +
        '<strong>' + esc(C.milestones[key].label) + '</strong>' +
        '<span class="small muted">' + (got ? 'पूरा हुआ' : 'अभी बाकी है') + '</span>' +
      '</div>';
    }).join('');

    view().innerHTML =
      '<div class="page-head">' +
        '<h2>सीखने की दुनिया</h2>' +
        '<p class="muted">नमस्ते ' + esc(p.name) + '! ' +
          (p.className ? esc(classLabel(p.className)) + ' · ' : '') +
          'उम्र: ' + esc(formatAge(ageOfProfile(p))) +
          ' — एक अध्याय चुनो और आगे बढ़ो।</p>' +
      '</div>' +
      '<div class="learn-list">' + cards + '</div>' +
      '<h3 class="section-title">सीखने के माइलस्टोन</h3>' +
      '<div class="ms-grid">' + ms + '</div>' +
      '<div class="row-actions">' +
        '<button class="btn btn-ghost" data-go="#/home">' + IC('back') + ' होम</button>' +
        '<button class="btn btn-outline" id="editProfile">' + IC('edit') + ' प्रोफ़ाइल बदलो</button>' +
        '<button class="btn btn-ghost" id="resetProgress">' + IC('bin') + ' प्रगति रीसेट करें</button>' +
      '</div>';

    bindGo();
    $('editProfile').onclick = function () {
      withFacilitator('प्रोफ़ाइल बदलने के लिए PIN डालें', function () {
        go('#/profile-form/' + p.id);
      });
    };
    $('resetProgress').onclick = function () {
      withFacilitator('प्रगति रीसेट करने के लिए PIN डालें', function () {
        openModal(
          '<h3>प्रगति रीसेट करें?</h3>' +
          '<p class="muted">' + esc(p.name) + ' की सारी सीखने की प्रगति हट जाएगी। प्रोफ़ाइल बनी रहेगी।</p>' +
          '<div class="modal-actions">' +
            '<button class="btn btn-ghost" id="mCancel">रद्द करें</button>' +
            '<button class="btn btn-danger" id="mOk">हाँ, रीसेट करें</button>' +
          '</div>'
        );
        $('mCancel').onclick = closeModal;
        $('mOk').onclick = function () {
          p.progress = {};
          p.milestones = {};
          p.lastModule = null;
          p.lastStep = 0;
          p.updatedAt = Date.now();
          saveProfiles().then(function () {
            closeModal();
            toast('प्रगति रीसेट कर दी गई।');
            renderLearn();
          });
        };
      });
    };
  }

  /* ================= स्क्रीन: अध्याय / कदम ================= */
  function renderStep(moduleId, stepIndex) {
    var mod = C.moduleById(moduleId);
    if (!mod) return go('#/learn');
    var p = currentProfile();
    if (!p) return go('#/profiles');
    if (stepIndex < 0) stepIndex = 0;
    if (stepIndex >= mod.steps.length) stepIndex = mod.steps.length - 1;
    var step = mod.steps[stepIndex];

    var progressHtml = '<div class="step-progress">';
    for (var i = 0; i < mod.steps.length; i++) {
      progressHtml += '<span class="step-dot' + (i === stepIndex ? ' active' : (i < stepIndex ? ' past' : '')) + '"></span>';
    }
    progressHtml += '</div>';

    var body = '';
    var nextLabel = stepIndex >= mod.steps.length - 1 ? 'अध्याय समाप्त' : 'आगे →';

    if (step.type === 'meet') {
      body =
        '<div class="step-meet">' +
          '<div class="mascot big">' + IC(step.icon || 'mascotWave') + '</div>' +
          '<h2>' + esc(step.title) + '</h2>' +
          '<p class="lead">' + esc(step.text) + '</p>' +
          '<ul class="point-list">' + (step.points || []).map(function (t) {
            return '<li><span class="tick">' + IC('check') + '</span>' + esc(t) + '</li>';
          }).join('') + '</ul>' +
        '</div>';
    } else if (step.type === 'story') {
      body =
        '<h2>' + esc(step.title) + '</h2>' +
        '<p class="story-name">' + esc(step.heading || '') + '</p>' +
        '<div class="story-grid">' + step.panels.map(function (pan) {
          return '<div class="story-panel"><div class="story-icon">' + IC(pan.icon) + '</div><p>' + esc(pan.text) + '</p></div>';
        }).join('') + '</div>';
    } else if (step.type === 'learn') {
      body =
        '<h2>' + esc(step.title) + '</h2>' +
        '<div class="learn-grid">' + step.cards.map(function (c) {
          return '<div class="learn-card"><div class="learn-icon">' + IC(c.icon) + '</div>' +
            '<h4>' + esc(c.label) + '</h4><p>' + esc(c.text) + '</p></div>';
        }).join('') + '</div>';
    } else if (step.type === 'activity' || step.type === 'practical') {
      body = '<div id="activityHost"></div>';
    } else if (step.type === 'done') {
      var ms = step.milestone ? C.milestones[step.milestone] : null;
      body =
        '<div class="step-done">' +
          '<div class="done-badge">' + IC('medal') + '</div>' +
          '<h2>' + esc(step.title) + '</h2>' +
          '<p class="lead">' + esc(step.text) + '</p>' +
          (ms ? '<div class="earned-chip">' + IC('medal') + '<span>माइलस्टोन: ' + esc(ms.label) + '</span></div>' : '') +
          '<div class="done-actions">' +
            '<button class="btn btn-outline big" data-go="#/learn">' + IC('home') + ' सीखने की सूची</button>' +
            '<button class="btn btn-primary big" id="nextChapter">अगला अध्याय →</button>' +
          '</div>' +
        '</div>';
    }

    var nextBtnHtml = (step.type === 'activity' || step.type === 'practical')
      ? '<button class="btn btn-primary big" id="stepNext" hidden>' + nextLabel + '</button>'
      : '<button class="btn btn-primary big" id="stepNext">' + nextLabel + '</button>';

    view().innerHTML =
      '<div class="chapter-head" style="--accent:' + mod.color + '">' +
        '<div class="chapter-icon">' + IC(mod.icon) + '</div>' +
        '<div class="grow">' +
          '<h2>' + esc(mod.title) + '</h2>' +
          '<p class="muted small">कदम ' + (stepIndex + 1) + ' / ' + mod.steps.length + ' · ' + esc(step.title) + '</p>' +
        '</div>' +
      '</div>' +
      progressHtml +
      '<div class="step-body card">' + body + '</div>' +
      '<div class="row-actions">' +
        '<button class="btn btn-ghost" data-go="#/home">' + IC('home') + ' होम</button>' +
        (stepIndex > 0 ? '<button class="btn btn-outline" data-go="#/module/' + mod.id + '/' + (stepIndex - 1) + '">' + IC('back') + ' पीछे</button>' : '') +
        '<span class="flex"></span>' +
        nextBtnHtml +
      '</div>';

    bindGo();

    var nextBtn = $('stepNext');
    if (nextBtn) {
      nextBtn.onclick = function () {
        recordStep(mod.id, stepIndex);
        if (stepIndex >= mod.steps.length - 1) {
          completeModule(mod.id);
          toast('अध्याय पूरा हुआ! बधाई हो!');
          go('#/learn');
        } else {
          go('#/module/' + mod.id + '/' + (stepIndex + 1));
        }
      };
    }

    var nextChapterBtn = $('nextChapter');
    if (nextChapterBtn) {
      nextChapterBtn.onclick = function () {
        recordStep(mod.id, stepIndex);
        completeModule(mod.id);
        var idx = 0;
        for (var i = 0; i < C.modules.length; i++) if (C.modules[i].id === mod.id) idx = i;
        var nxt = C.modules[idx + 1];
        if (nxt) {
          go('#/module/' + nxt.id + '/0');
        } else {
          toast('आपने तीनों अध्याय पूरे कर लिए! बहुत बढ़िया!');
          go('#/achievements');
        }
      };
    }

    if (step.type === 'activity' || step.type === 'practical') {
      var host = $('activityHost');
      global.Activities.render(host, step.activity, {
        onTaskDone: function () {
          recordActivity(mod.id, step.activity.id, step.activity.milestone);
        },
        onDone: function () {
          recordStep(mod.id, stepIndex);
          var btn = $('stepNext');
          if (btn) {
            btn.hidden = false;
            btn.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }
        }
      });
    } else {
      recordStep(mod.id, stepIndex);
    }
  }

  /* ================= स्क्रीन: उपलब्धियाँ ================= */
  /* ============ Phase 2: My Achievements / Learning Dashboard ============ */
  /* मॉड्यूल स्थिति — केवल केंद्रीय इंजन के परिणाम से (दूसरी गणना नहीं) */
  function moduleStatusInfo(p, mod) {
    var S = global.Skills;
    var elig = S.evaluateEligibility({
      profile: p, moduleId: mod.id, settings: data.settings, teachers: data.teachers || []
    });
    var cert = null;
    (data.certificates || []).forEach(function (c) {
      if (c.childId === p.id && c.moduleId === mod.id && c.status !== 'superseded') cert = c;
    });
    var d = elig.detail;
    var total = d.mandatoryTotal;
    var verified = d.verifiedCount;
    var skills = S.skillsOfModule(mod.id).filter(function (s) { return s.active; });
    var stat = skills.map(function (sk) {
      var rec = p.skills && p.skills[sk.id];
      return { skill: sk, rec: rec || S.skillRecord(p, sk.id) };
    });
    var completed = stat.filter(function (x) { return x.rec.status === 'COMPLETED'; }).length;
    var inProgress = stat.filter(function (x) {
      return x.rec.status === 'INTRODUCED' || x.rec.status === 'PRACTISED';
    }).length;
    var awaiting = stat.filter(function (x) { return x.rec.status === 'COMPLETED'; }).length;
    var remaining = stat.filter(function (x) {
      return x.rec.status === 'NOT_STARTED' && x.skill.mandatory;
    }).length;

    /* प्रदर्शन स्थिति — इंजन के उत्तर से (स्वतंत्र गणना नहीं) */
    var label, kind;
    if (cert) { label = 'Certificate Issued · प्रमाणपत्र जारी'; kind = 'issued'; }
    else if (elig.eligible) { label = 'Eligible for Certificate · प्रमाणपत्र हेतु पात्र'; kind = 'eligible'; }
    else if (elig.reasons.length && elig.reasons.every(function (r) { return r.indexOf('सत्यापित नहीं') > -1 || r.indexOf('अधिकृत शिक्षक') > -1; })) {
      label = 'Awaiting Skill Verification · कौशल सत्यापन बाकी'; kind = 'awaiting';
    } else if ((data.settings && data.settings.requireApprovalForCertificate) &&
               (p.identity && p.identity.status) !== 'approved' && d.verifiedCount === d.mandatoryTotal) {
      label = 'Pending Identity Approval · पहचान स्वीकृति बाकी'; kind = 'identity';
    } else if (stat.some(function (x) { return x.rec.status !== 'NOT_STARTED'; })) {
      label = 'Learning In Progress · सीखने में प्रगति'; kind = 'progress';
    } else if (elig.reasons.length && elig.reasons.some(function (r) { return r.indexOf('अपवाद') > -1; })) {
      label = 'Blocked · अवरुद्ध'; kind = 'blocked';
    } else {
      label = 'Learning Not Started · सीखना शुरू नहीं'; kind = 'notstarted';
    }

    return {
      elig: elig, cert: cert, label: label, kind: kind,
      total: total, verified: verified, completed: completed,
      inProgress: inProgress, awaiting: awaiting, remaining: remaining,
      stat: stat, pct: total ? Math.round((verified / total) * 100) : 0
    };
  }

  /* बाल-अनुकूल डैशबोर्ड HTML — बच्चे/शिक्षक/व्यवस्थापक सबके लिए
     opts: { role: 'child'|'teacher'|'admin', showCert: bool } */
  function learningDashboardHtml(p, opts) {
    opts = opts || {};
    var role = opts.role || 'child';
    var showCert = opts.showCert !== false && role === 'child';
    var centre = (data.settings && data.settings.labName) || 'यह केंद्र';
    var age = ageOfProfile(p);

    /* छात्र पहचान */
    var identity =
      '<div class="card dash-identity">' +
        avatarHtml(p, 'big') +
        '<div class="grow">' +
          '<h2>' + esc(p.name) + '</h2>' +
          '<p class="dash-sid">छात्र ID (Student ID): <strong>' + esc(p.studentId || '—') + '</strong></p>' +
          '<p class="muted small">' + esc(classLabel(p.className) || 'कक्षा —') +
            (p.school ? ' · ' + esc(p.school) : '') + ' · ' + esc(centre) + '</p>' +
          (age ? '<p class="muted small">उम्र: ' + esc(formatAge(age)) + '</p>' : '') +
        '</div>' +
      '</div>';

    /* सीखने का सारांश */
    var infos = C.modules.map(function (m) { return moduleStatusInfo(p, m); });
    var started = infos.filter(function (i) { return i.kind !== 'notstarted'; }).length;
    var inProg = infos.filter(function (i) { return i.kind === 'progress' || i.kind === 'awaiting' || i.kind === 'identity'; }).length;
    var doneMods = infos.filter(function (i) { return i.cert || i.elig.eligible; }).length;
    var issued = infos.filter(function (i) { return !!i.cert; }).length;

    var overview =
      '<div class="stat-grid">' +
        '<div class="stat-card"><div class="stat-icon">' + IC('book') + '</div><div class="stat-num">3</div><div class="stat-label">कुल मॉड्यूल</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('hand') + '</div><div class="stat-num">' + started + '</div><div class="stat-label">शुरू किए</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('clock') + '</div><div class="stat-num">' + inProg + '</div><div class="stat-label">प्रगति में</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('check') + '</div><div class="stat-num">' + doneMods + '</div><div class="stat-label">पूर्ण/पात्र</div></div>' +
        '<div class="stat-card"><div class="stat-icon">' + IC('medal') + '</div><div class="stat-num">' + issued + '</div><div class="stat-label">प्रमाणपत्र जारी</div></div>' +
      '</div>';

    /* मॉड्यूल कार्ड */
    var cards = infos.map(function (i, idx) {
      var m = C.modules[idx];
      var skillRows = i.stat.map(function (x) {
        var hi = global.Skills.STATUS_HI[x.rec.status] || x.rec.status;
        var isVerified = x.rec.status === 'VERIFIED';
        return '<li class="skill-line">' +
          '<span class="tick">' + IC(isVerified ? 'check' : (x.rec.status === 'COMPLETED' ? 'clock' : 'warning')) + '</span>' +
          '<div class="grow"><strong>' + esc(x.skill.name) + '</strong>' +
          '<br><span class="small muted">' + esc(x.skill.objective) + '</span></div>' +
          '<span class="skill-status st-' + x.rec.status + '">' + hi + '</span>' +
          (x.rec.status === 'COMPLETED' ? '<span class="chip off tiny">सत्यापन बाकी</span>' : '') +
          (x.rec.learningDate && x.rec.status !== 'NOT_STARTED' ? '<br><span class="small muted">सीखा: ' + esc(formatDate(x.rec.learningDate)) + '</span>' : '') +
          (isVerified && x.rec.verificationDate ? '<br><span class="small muted">सत्यापित: ' + esc(formatDate(x.rec.verificationDate)) + '</span>' : '') +
        '</li>';
      }).join('');

      return '<div class="module-dash-card">' +
        '<div class="dash-card-head" style="border-color:' + m.color + '">' +
          '<div class="module-icon">' + IC(m.icon) + '</div>' +
          '<div class="grow">' +
            '<h3>' + esc(m.titleEn) + '</h3>' +
            '<p class="small muted">' + esc(m.title) + ' — ' + esc(m.tagline) + '</p>' +
          '</div>' +
          '<span class="chip ' + (i.kind === 'issued' || i.kind === 'eligible' ? 'on' : (i.kind === 'blocked' ? 'off' : 'id-pending')) + '">' + esc(i.label) + '</span>' +
        '</div>' +
        '<div class="dash-progress">' +
          '<div class="progress tall"><div class="progress-fill" style="width:' + i.pct + '%;background:' + m.color + '"></div></div>' +
          '<span class="small muted">' + i.verified + '/' + i.total + ' कौशल सत्यापित (' + i.pct + '%)</span>' +
        '</div>' +
        '<div class="dash-chips">' +
          '<span class="chip on">' + i.verified + ' सत्यापित</span>' +
          '<span class="chip id-pending">' + i.awaiting + ' सत्यापन बाकी</span>' +
          '<span class="chip id-pending">' + i.inProgress + ' अभ्यास/परिचित</span>' +
          '<span class="chip off">' + i.remaining + ' बाकी अनिवार्य</span>' +
        '</div>' +
        '<details class="skill-details"><summary>कौशल देखें (विस्तार)</summary>' +
          '<ul class="point-list compact">' + skillRows + '</ul>' +
          (role === 'child' ? '<p class="note small">टिप्पणी: सत्यापन बाकी कौशल आपके शिक्षक जाँचकर पूरा करेंगे — यह सामान्य है।</p>' : '') +
        '</details>' +
        (showCert ? certSectionHtml(p, m, i) : '') +
      '</div>';
    }).join('');

    return identity + overview + '<div class="dash-modules">' + cards + '</div>';
  }

  /* ============ उपस्थिति अनुभाग (बच्चे की प्रोफ़ाइल — सीखने से अलग) ============ */
  function attendanceSectionHtml(p, filter) {
    var A = global.Attendance;
    var store = { classSessions: data.classSessions, attendance: data.attendance, profiles: data.profiles };
    filter = filter || {};
    var summary = A.attendanceSummary(p, store, filter);
    var now = new Date();
    var week = A.weekRange(A.ymd(now));
    var month = A.monthRange(A.ymd(now).slice(0, 7));
    var weekSum = A.attendanceSummary(p, store, { from: week.from, to: week.to });
    var monthSum = A.attendanceSummary(p, store, { from: month.from, to: month.to });
    var fu = A.followUpFor(p, store, {});

    var rows = (data.classSessions || []).filter(function (s) {
      if (s.status === 'CANCELLED') return false;
      if (!A.childEligible(p, s)) return false;
      if (filter.from && s.date < filter.from) return false;
      if (filter.to && s.date > filter.to) return false;
      if (filter.moduleId && s.moduleId !== filter.moduleId) return false;
      return true;
    }).sort(function (x, y) { return x.date < y.date ? 1 : -1; }).map(function (s) {
      var rec = A.findAttendance(data, s.sessionId, p.studentId || p.id);
      var tName = '';
      (data.teachers || []).forEach(function (t) { if (t.id === s.teacherId) tName = t.name; });
      var mod = C.moduleById(s.moduleId);
      var st = rec ? rec.status : null;
      return '<tr>' +
        '<td>' + esc(s.date) + '</td>' +
        '<td><strong>' + esc(s.sessionId) + '</strong></td>' +
        '<td>' + esc(mod ? mod.title : (s.moduleId || '—')) + '</td>' +
        '<td>' + esc(s.topic || '—') + '</td>' +
        '<td>' + esc(tName || '—') + '</td>' +
        '<td>' + (st
          ? '<span class="chip ' + (st === 'PRESENT' ? 'on' : (st === 'EXCUSED' ? 'id-pending' : 'off')) + '">' + esc(A.ATT_HI[st]) + '</span>'
          : '<span class="chip id-pending">दर्ज नहीं</span>') + '</td>' +
      '</tr>';
    }).join('');

    return '<h3 class="section-title">उपस्थिति (Attendance) — सीखने की प्रगति से अलग</h3>' +
      '<div class="card">' +
        '<div class="stat-grid">' +
          '<div class="stat-card"><div class="stat-icon">' + IC('check') + '</div>' +
            '<div class="stat-num">' + (summary.percentage === null ? 'N/A' : summary.percentage + '%') + '</div>' +
            '<div class="stat-label">कुल उपस्थिति (' + summary.numerator + '/' + summary.denominator + ')</div></div>' +
          '<div class="stat-card"><div class="stat-icon">' + IC('clock') + '</div>' +
            '<div class="stat-num">' + (weekSum.percentage === null ? 'N/A' : weekSum.percentage + '%') + '</div>' +
            '<div class="stat-label">यह सप्ताह (सोम–रवि): ' + weekSum.numerator + '/' + weekSum.denominator + '</div></div>' +
          '<div class="stat-card"><div class="stat-icon">' + IC('medal') + '</div>' +
            '<div class="stat-num">' + (monthSum.percentage === null ? 'N/A' : monthSum.percentage + '%') + '</div>' +
            '<div class="stat-label">यह महीना: ' + monthSum.numerator + '/' + monthSum.denominator + '</div></div>' +
          '<div class="stat-card"><div class="stat-icon">' + IC('hand') + '</div>' +
            '<div class="stat-num">' + summary.present + ' / ' + summary.absent + ' / ' + summary.excused + '</div>' +
            '<div class="stat-label">उपस्थित / अनुपस्थित / स्वीकृत</div></div>' +
        '</div>' +
        (fu.required
          ? '<div class="note"><strong>FOLLOW-UP REQUIRED · विशेष ध्यान आवश्यक</strong><br>' +
            'पिछले ' + fu.count + ' सत्रों में अनुपस्थिति — शिक्षक/व्यवस्थापक सहायक अनुवर्ती नोट दर्ज कर सकते हैं। ' +
            'यह केवल सहायक स्मरण है, कोई दंड नहीं।</div>'
          : '') +
        '<div class="toolbar">' +
          '<input class="field" type="date" id="attFrom" value="' + esc(filter.from || '') + '" style="max-width:170px">' +
          '<input class="field" type="date" id="attTo" value="' + esc(filter.to || '') + '" style="max-width:170px">' +
          '<select class="field" id="attMod" style="max-width:220px">' +
            '<option value="">सभी मॉड्यूल</option>' +
            C.modules.map(function (m) {
              return '<option value="' + m.id + '"' + (filter.moduleId === m.id ? ' selected' : '') + '>' + esc(m.title) + '</option>';
            }).join('') +
          '</select>' +
          '<button class="btn btn-primary" id="attApply">फ़िल्टर</button>' +
        '</div>' +
        '<div class="table-card"><table class="records"><thead><tr>' +
        '<th>तिथि</th><th>सत्र ID</th><th>मॉड्यूल</th><th>विषय/कार्य</th><th>शिक्षक</th><th>स्थिति</th>' +
        '</tr></thead><tbody>' + (rows || '<tr><td colspan="6">कोई सत्र रिकॉर्ड नहीं</td></tr>') + '</tbody></table></div>' +
        '<p class="small muted">नोट: उपस्थिति प्रतिशत = उपस्थित पात्र आयोजित सत्र ÷ पात्र आयोजित सत्र। ' +
        'रद्द सत्र, नामांकन से पहले के सत्र और स्वीकृत अनुपस्थिति (EXCUSED) गणना से बाहर। ' +
        'कोई पात्र सत्र न हो तो N/A दिखता है। यह प्रतिशत सीखने/प्रमाणपत्र से अलग है।</p>' +
      '</div>';
  }

  function certSectionHtml(p, m, info) {
    if (info.cert) {
      var c = info.cert;
      return '<div class="cert-mini">' +
        '<div class="cert-mini-head">' + IC('medal') + ' जारी प्रमाणपत्र</div>' +
        '<div class="cert-mini-grid">' +
          '<span>शीर्षक: <strong>' + esc(c.moduleName || m.titleEn) + '</strong></span>' +
          '<span>प्रमाणपत्र ID: <strong>' + esc(c.certId) + '</strong></span>' +
          '<span>छात्र ID: <strong>' + esc(c.studentId || p.studentId || '—') + '</strong></span>' +
          '<span>मॉड्यूल: <strong>' + esc(m.title) + '</strong></span>' +
          '<span>पूर्णता तिथि: ' + esc(formatDate(c.completionDate)) + '</span>' +
          '<span>जारी तिथि: ' + esc(formatDate(c.issueDate)) + '</span>' +
        '</div>' +
        '<div class="row-actions tight">' +
          '<button class="btn btn-primary" data-go="#/certificate/' + m.id + '">' + IC('download') + ' PDF डाउनलोड / पुनः-डाउनलोड</button>' +
        '</div>' +
      '</div>';
    }
    return '';
  }

  function renderAchievements() {
    var p = currentProfile();
    if (!p) return go('#/profiles');

    view().innerHTML =
      '<div class="page-head">' +
        '<h2>' + esc(p.name) + ' की सीखने की यात्रा · My Achievements</h2>' +
        '<p class="muted">यहाँ कोई रैंकिंग या तुलना नहीं — केवल आपकी अपनी प्रगति है।</p>' +
      '</div>' +
      learningDashboardHtml(p, { role: 'child', showCert: true }) +
      attendanceSectionHtml(p, state.attendanceFilter || {}) +
      '<h3 class="section-title">सीखने के माइलस्टोन</h3>' +
      '<div class="ms-grid big">' + Object.keys(C.milestones).map(function (key) {
        var got = p.milestones && p.milestones[key];
        return '<div class="ms-card big' + (got ? ' earned' : '') + '">' +
          '<div class="ms-icon">' + IC(got ? 'medal' : 'lock') + '</div>' +
          '<strong>' + esc(C.milestones[key].label) + '</strong>' +
          '<p class="small muted">' + esc(C.milestones[key].text) + '</p>' +
          '<span class="small muted">' + (got ? 'पूरा हुआ · ' + formatDate(got) : 'अभी बाकी है') + '</span>' +
        '</div>';
      }).join('') + '</div>' +

      '<div class="row-actions">' +
        '<button class="btn btn-ghost" data-go="#/home">' + IC('home') + ' होम</button>' +
        '<button class="btn btn-primary" data-go="#/learn">सीखना जारी रखें</button>' +
      '</div>';
    bindGo();
    var attApply = $('attApply');
    if (attApply) {
      attApply.onclick = function () {
        state.attendanceFilter = {
          from: $('attFrom').value || '',
          to: $('attTo').value || '',
          moduleId: $('attMod').value || ''
        };
        renderAchievements();
      };
    }
  }

  /* ================= स्क्रीन: मदद / गोपनीयता ================= */
  function renderHelp() {
    view().innerHTML =
      '<div class="page-head"><h2>मदद, गोपनीयता और जानकारी</h2>' +
      '<p class="muted">Ujjawal बालमित्र — Ujjawal Computer Lab के लिए।</p></div>' +

      '<div class="card about-logo"><img src="assets/logo.png" alt="Ujjawal — Giving wings to Balmitra dreams"></div>' +

      '<div class="help-grid">' +
        '<div class="card"><h3>' + IC('shield') + ' गोपनीयता</h3>' +
        '<ul class="point-list">' +
          '<li>बच्चों के नाम, फ़ोटो और प्रगति केवल इसी कंप्यूटर/ब्राउज़र में सुरक्षित रहती है।</li>' +
          '<li>कोई भी जानकारी इंटरनेट पर नहीं भेजी जाती और न ही सार्वजनिक वेबसाइट पर दिखाई जाती है।</li>' +
          '<li>फ़ोटो और व्यक्तिगत जानकारी संग्रह करने से पहले माता-पिता / संस्था की अनुमति लें।</li>' +
          '<li>हर प्रोफ़ाइल में सहमति रिकॉर्ड दर्ज होता है — नियम स्वीकृति, अभिभावक की सहमति और अलग फ़ोटो-सहमति।</li>' +
          '<li>अभिभावक किसी भी समय फ़ोटो-सहमति वापस ले सकते हैं; फ़ोटो तुरंत दिखनी बंद हो जाती है।</li>' +
          '<li>व्यवस्थापक पैनल से किसी भी बच्चे का रिकॉर्ड हटाया या निर्यात किया जा सकता है।</li>' +
        '</ul></div>' +

        '<div class="card"><h3>' + IC('lock') + ' सुरक्षा</h3>' +
        '<ul class="point-list">' +
          '<li>इस ऐप में कभी भी असली पासवर्ड या OTP नहीं माँगा जाता।</li>' +
          '<li>व्यवस्थापक पासवर्ड और फैसिलिटेटर PIN छिपे रूप (hash) में सुरक्षित रहते हैं।</li>' +
          '<li>व्यवस्थापक पैनल बच्चों के लिए नहीं है — यह शिक्षक/व्यवस्थापक के लिए है।</li>' +
        '</ul></div>' +

        '<div class="card"><h3>' + IC('download') + ' ऑफ़लाइन उपयोग</h3>' +
        '<ul class="point-list">' +
          '<li>पूरा ऐप बिना इंटरनेट के चलता है।</li>' +
          '<li>Windows पर START-WINDOWS.bat दो बार दबाएँ।</li>' +
          '<li>Mac पर START-MAC.command दो बार दबाएँ।</li>' +
          '<li>ऑफ़लाइन संस्करण का डेटा और वेबसाइट का डेटा अलग-अलग रहता है — पर अब अपलोड से सिंक हो सकता है: "व्यवस्थापक → लैब डेटा" में बैकअप फ़ाइल अपलोड करें और "सिंक" चुनें।</li>' +
        '</ul></div>' +

        '<div class="card"><h3>' + IC('help') + ' सीखने का तरीका</h3>' +
        '<ul class="point-list">' +
          '<li>हर अध्याय में: Ujjawal से मिलो → कहानी → चित्रों से सीखो → खेल → असली काम → बधाई।</li>' +
          '<li>हर खेल में संकेत (hint) बटन उपलब्ध है।</li>' +
          '<li>प्रगति अपने आप सहेजी जाती है।</li>' +
        '</ul></div>' +
      '</div>' +

      '<div class="row-actions"><button class="btn btn-primary" data-go="#/home">' + IC('home') + ' होम</button></div>';
    bindGo();
  }

  /* ================= शुरुआत ================= */
  function init() {
    Store.init().then(function (mode) {
      var el = $('storageMode');
      if (el) el.textContent = 'स्टोरेज: ' + mode;
      return loadAll();
    }).then(function () {
      if (location.hash === '#/setup' && data.settings && data.settings.setupDone) {
        location.hash = '#/home';
      }
      route();
    });

    window.addEventListener('hashchange', route);

    var brand = $('brandHome');
    if (brand) brand.addEventListener('click', function () { go('#/home'); });

    Array.prototype.forEach.call(document.querySelectorAll('[data-nav]'), function (n) {
      n.addEventListener('click', function () {
        var t = n.getAttribute('data-nav');
        if (t === 'home') go('#/home');
        else if (t === 'learn') go('#/learn');
        else if (t === 'admin') go('#/admin');
        else if (t === 'help') go('#/help');
      });
    });

    if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
  }

  global.App = {
    init: init,
    go: go,
    toast: toast,
    openModal: openModal,
    closeModal: closeModal,
    download: download,
    formatDate: formatDate,
    esc: esc,
    $: $,
    view: view,
    bindGo: bindGo,
    avatarHtml: avatarHtml,
    dreamOf: dreamOf,
    verifyPassword: verifyPassword,
    verifyPin: verifyPin,
    verifyMaster: verifyMaster,
    hasMaster: hasMaster,
    masterName: masterName,
    MASTER_DEFAULT: MASTER_DEFAULT,
    verifyAdminCredentials: verifyAdminCredentials,
    verifyTeacherCredentials: verifyTeacherCredentials,
    askPin: askPin,
    withFacilitator: withFacilitator,
    getProfile: getProfile,
    currentProfile: currentProfile,
    state: state,
    data: data,
    saveProfiles: saveProfiles,
    saveSettings: saveSettings,
    saveLabs: saveLabs,
    saveTeachers: saveTeachers,
    saveAdmins: saveAdmins,
    saveSessions: saveSessions,
    saveSignatories: saveSignatories,
    saveCertificates: saveCertificates,
    issueCertificate: issueCertificate,
    reissueCertificate: reissueCertificate,
    checkEligibility: checkEligibility,
    saveSkillConfig: saveSkillConfig,
    saveAuditLog: saveAuditLog,
    saveClassSessions: saveClassSessions,
    saveAttendance: saveAttendance,
    saveFollowups: saveFollowups,
    applySkillConfig: applySkillConfig,
    learningDashboardHtml: learningDashboardHtml,
    moduleStatusInfo: moduleStatusInfo,
    loadAll: loadAll,
    modulePercent: modulePercent,
    calcAge: calcAge,
    formatAge: formatAge,
    formatAgeFull: formatAgeFull,
    ageOfProfile: ageOfProfile,
    todayISO: todayISO,
    nextStudentId: nextStudentId,
    photoAllowed: photoAllowed,
    consentOf: consentOf,
    identityOf: identityOf,
    identityStatus: identityStatus,
    classList: classList,
    classLabel: classLabel,
    RELATIONSHIPS: RELATIONSHIPS,
    TERMS_VERSION: TERMS_VERSION
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
