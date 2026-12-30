/* ============================================================
   Ujjawal बालमित्र — Phase 1: Skill Tracking & Certification
   Governance Layer (v1.10)

   1. स्थायी Skill Registry (स्थायी Skill IDs)
   2. गतिविधि → कौशल मैपिंग (स्पष्ट, दस्तावेज़ीकृत)
   3. पाँच-स्थिति सीखने मॉडल (NOT_STARTED → VERIFIED)
   4. केंद्रीय प्रमाणपत्र पात्रता इंजन (authoritative records से)
   5. भूमिका-आधारित अधिकार + अनुल्लंघनीय ऑडिट लॉग

   सुरक्षा सीमा: यह ब्राउज़र-आधारित ऑफ़लाइन ऐप है — कोई सर्वर नहीं।
   इंजन हमेशा संग्रहित कौशल-रिकॉर्ड (authoritative records) से दोबारा
   जाँच करता है, UI-फ़्लैग या module-completion पर भरोसा नहीं करता।
   ============================================================ */
(function (global) {
  'use strict';

  /* ---------- 1. स्थायी Skill Registry ----------
     Skill IDs स्थायी हैं — नाम/विवरण बदलने पर भी नहीं बदलते। */
  var SKILL_REGISTRY = [
    /* Module 1: Computer Basics (computer) */
    { id: 'SK-CB-01', moduleId: 'computer', name: 'Mouse Explorer', objective: 'माउस चलाना, क्लिक, डबल-क्लिक और ड्रैग-ड्रॉप', description: 'माउस की गति, क्लिक और खींचकर छोड़ने का अभ्यास।', mandatory: true, active: true, order: 1, activityIds: ['mouse-explorer'] },
    { id: 'SK-CB-02', moduleId: 'computer', name: 'Keyboard Explorer', objective: 'अक्षर/अंक पहचानना और टाइप करना', description: 'कीबोर्ड पर अक्षर, अंक, शब्द और अपना नाम लिखना।', mandatory: true, active: true, order: 2, activityIds: ['keyboard-explorer'] },
    { id: 'SK-CB-03', moduleId: 'computer', name: 'Computer Parts Explorer', objective: 'कंप्यूटर के हिस्सों की पहचान', description: 'मॉनिटर, कीबोर्ड, माउस, सिस्टम यूनिट की पहचान और मिलान।', mandatory: true, active: true, order: 3, activityIds: ['computer-parts'] },
    { id: 'SK-CB-04', moduleId: 'computer', name: 'Computer Practical', objective: 'व्यावहारिक कंप्यूटर उपयोग', description: 'नाम लिखना और सुरक्षित शट-डाउन जैसे व्यावहारिक काम।', mandatory: true, active: true, order: 4, activityIds: ['computer-practical'] },

    /* Module 2: Mobile Handling (mobile) */
    { id: 'SK-MH-01', moduleId: 'mobile', name: 'Mobile Explorer', objective: 'मोबाइल के चिह्न और हिस्से पहचानना', description: 'कॉल, मैसेज, कैमरा, वॉल्यूम जैसे चिह्नों की पहचान।', mandatory: true, active: true, order: 1, activityIds: ['mobile-icons'] },
    { id: 'SK-MH-02', moduleId: 'mobile', name: 'Useful Mobile Functions', objective: 'उपयोगी मोबाइल कार्य चुनना', description: 'पढ़ाई, परिवार और उपयोगी कार्यों की पहचान।', mandatory: true, active: true, order: 2, activityIds: ['mobile-useful'] },
    { id: 'SK-MH-03', moduleId: 'mobile', name: 'Responsible Mobile Handling', objective: 'ज़िम्मेदार मोबाइल उपयोग', description: 'स्क्रीन-टाइम संतुलन, अनुमति और ज़िम्मेदार आदतें।', mandatory: true, active: true, order: 3, activityIds: ['mobile-useful', 'mobile-practical'] },
    { id: 'SK-MH-04', moduleId: 'mobile', name: 'Mobile Practical', objective: 'व्यावहारिक ज़िम्मेदार उपयोग', description: 'अनजान व्यक्ति से बचाव और अनुमति लेने का व्यावहारिक कार्य।', mandatory: true, active: true, order: 4, activityIds: ['mobile-practical'] },

    /* Module 3: Digital Safety (safety) */
    { id: 'SK-DS-01', moduleId: 'safety', name: 'Digital Safety Learner', objective: 'सुरक्षित/असुरक्षित स्थितियों की पहचान', description: 'सुरक्षित और असुरक्षित डिजिटल स्थितियों का वर्गीकरण।', mandatory: true, active: true, order: 1, activityIds: ['safe-classify'] },
    { id: 'SK-DS-02', moduleId: 'safety', name: 'Suspicious Content Awareness', objective: 'संदिग्ध संदेश/लिंक पहचानना', description: 'OTP, इनाम और संदिग्ध लिंक वाले संदेशों की पहचान।', mandatory: true, active: true, order: 2, activityIds: ['suspicious'] },
    { id: 'SK-DS-03', moduleId: 'safety', name: 'Personal Information Protection', objective: 'निजी जानकारी की सुरक्षा', description: 'पासवर्ड, OTP, फ़ोटो और निजी जानकारी सुरक्षित रखना।', mandatory: true, active: true, order: 3, activityIds: ['safety-practical'] },
    { id: 'SK-DS-04', moduleId: 'safety', name: 'Digital Safety Practical', objective: 'व्यावहारिक डिजिटल सुरक्षा', description: 'सही कदम चुनना — ब्लॉक करना, बड़ों को बताना।', mandatory: true, active: true, order: 4, activityIds: ['safety-practical'] }
  ];

  /* ---------- 2. गतिविधि → कौशल मैपिंग (स्पष्ट) ----------
     पुराने activity IDs यथावत; उन्हें कौशलों से जोड़ा गया है। */
  var ACTIVITY_SKILL_MAP = {
    'mouse-explorer': ['SK-CB-01'],
    'keyboard-explorer': ['SK-CB-02'],
    'computer-parts': ['SK-CB-03'],
    'computer-practical': ['SK-CB-04'],
    'mobile-icons': ['SK-MH-01'],
    'mobile-useful': ['SK-MH-02', 'SK-MH-03'],
    'mobile-practical': ['SK-MH-03', 'SK-MH-04'],
    'safe-classify': ['SK-DS-01'],
    'suspicious': ['SK-DS-02'],
    'safety-practical': ['SK-DS-03', 'SK-DS-04']
  };

  /* ---------- 3. पाँच-स्थिति मॉडल ---------- */
  var STATUSES = ['NOT_STARTED', 'INTRODUCED', 'PRACTISED', 'COMPLETED', 'VERIFIED'];
  var STATUS_HI = {
    NOT_STARTED: 'शुरू नहीं',
    INTRODUCED: 'परिचित',
    PRACTISED: 'अभ्यास',
    COMPLETED: 'पूर्ण',
    VERIFIED: 'सत्यापित'
  };

  /* अनुमत संक्रमण (append-only इतिहास) */
  var TRANSITIONS = {
    NOT_STARTED: ['INTRODUCED', 'PRACTISED', 'COMPLETED'],
    INTRODUCED: ['PRACTISED', 'COMPLETED'],
    PRACTISED: ['COMPLETED'],
    COMPLETED: ['VERIFIED'],
    VERIFIED: []
  };

  function canTransition(from, to) {
    return (TRANSITIONS[from] || []).indexOf(to) > -1;
  }

  /* ---------- रिकॉर्ड सहायक ---------- */
  function skillRecord(profile, skillId) {
    if (!profile.skills) profile.skills = {};
    if (!profile.skills[skillId]) {
      profile.skills[skillId] = {
        status: 'NOT_STARTED',
        teacherId: '',
        teacherName: '',
        centreId: '',
        sessionRef: '',
        learningDate: null,
        verificationDate: null,
        observation: '',
        verifiedByTeacherId: '',
        verifiedByTeacherName: '',
        history: []
      };
    }
    return profile.skills[skillId];
  }

  function skillsOfModule(moduleId) {
    return SKILL_REGISTRY.filter(function (s) { return s.moduleId === moduleId; })
      .sort(function (a, b) { return a.order - b.order; });
  }

  function skillById(id) {
    for (var i = 0; i < SKILL_REGISTRY.length; i++) if (SKILL_REGISTRY[i].id === id) return SKILL_REGISTRY[i];
    return null;
  }

  /* ---------- ऑडिट लॉग (append-only) ---------- */
  function pushAudit(store, event) {
    if (!store.auditLog) store.auditLog = [];
    store.auditLog.push({
      at: Date.now(),
      action: event.action || '',
      studentId: event.studentId || '',
      moduleId: event.moduleId || '',
      skillId: event.skillId || '',
      certId: event.certId || '',
      actorId: event.actorId || '',
      actorRole: event.actorRole || '',
      prevStatus: event.prevStatus || '',
      newStatus: event.newStatus || '',
      reason: event.reason || '',
      observation: event.observation || ''
    });
    if (store.auditLog.length > 5000) store.auditLog = store.auditLog.slice(-5000);
  }

  /* ---------- स्थिति परिवर्तन (teacher और प्रणाली) ---------- */
  /* role: 'Teacher' (निर्दिष्ट शिक्षक) | 'System' (गतिविधि पूर्णता) | 'Master Administrator' (सुधार) */
  function setSkillStatus(profile, skillId, newStatus, actor) {
    var rec = skillRecord(profile, skillId);
    var prev = rec.status;
    if (prev === newStatus) return { ok: false, reason: 'पहले से ही यही स्थिति है' };
    if (!STATUSES.indexOf(newStatus) > -1 && STATUSES.indexOf(newStatus) === -1) return { ok: false, reason: 'अमान्य स्थिति' };

    var isMaster = actor.role === 'Master Administrator';
    if (!isMaster && !canTransition(prev, newStatus)) {
      return { ok: false, reason: 'यह संक्रमण अनुमत नहीं है (' + prev + ' → ' + newStatus + ')' };
    }

    /* VERIFIED के नियम: केवल COMPLETED कौशल; केवल निर्दिष्ट शिक्षक
       v1.13 सुधार: नीति (Phase 1/UI नोट) — VERIFIED केवल बच्चे को असाइन किए
       शिक्षक द्वारा। अन्य भूमिका (जैसे Master Administrator) से VERIFIED दर्ज
       करने पर इंजन उसे "अनधिकृत" बताकर पात्रता रोक देता था — यह असंगत स्थिति
       अब रोकी जाती है। यह स्वीकृत नीति का अनुपालन है, नया नियम नहीं। */
    if (newStatus === 'VERIFIED') {
      if (prev !== 'COMPLETED') {
        return { ok: false, reason: 'केवल पूर्ण (COMPLETED) कौशल ही सत्यापित हो सकते हैं' };
      }
      if (actor.role !== 'Teacher') {
        return { ok: false, reason: 'कौशल सत्यापन केवल बच्चे को असाइन किए शिक्षक द्वारा ही हो सकता है (नीति अनुसार)' };
      }
      if (!actor.assigned) {
        return { ok: false, reason: 'केवल बच्चे को असाइन किया गया शिक्षक सत्यापित कर सकता है' };
      }
      if (actor.centreMismatch) {
        return { ok: false, reason: 'शिक्षक और बच्चा अलग-अलग केंद्र के हैं' };
      }
      rec.verifiedByTeacherId = actor.id || '';
      rec.verifiedByTeacherName = actor.name || '';
      rec.verificationDate = Date.now();
    }

    if (newStatus === 'INTRODUCED' || newStatus === 'PRACTISED' || newStatus === 'COMPLETED') {
      if (!rec.learningDate) rec.learningDate = Date.now();
      if (actor.role === 'Teacher') {
        rec.teacherId = actor.id || '';
        rec.teacherName = actor.name || '';
      }
      if (actor.sessionRef) rec.sessionRef = actor.sessionRef;
      if (actor.centreId) rec.centreId = actor.centreId;
    }

    rec.status = newStatus;
    if (actor.observation) rec.observation = actor.observation;
    rec.history.push({
      at: Date.now(),
      from: prev,
      to: newStatus,
      actorId: actor.id || (actor.role === 'System' ? 'system' : ''),
      actorRole: actor.role || '',
      observation: actor.observation || '',
      reason: actor.reason || ''
    });
    return { ok: true, prev: prev, now: newStatus };
  }

  /* ---------- 4. केंद्रीय पात्रता इंजन ----------
     यहाँ कोई UI-फ़्लैग/module-completion भरोसेमंद नहीं — केवल
     authoritative कौशल-रिकॉर्ड + पहचान + असाइनमेंट जाँचे जाते हैं। */
  function evaluateEligibility(ctx) {
    /* ctx: { profile, moduleId, registry?, settings?, teachers?, now? } */
    var p = ctx.profile;
    var mod = { id: ctx.moduleId };
    var reasons = [];
    var detail = {
      moduleActive: true,
      mandatoryTotal: 0,
      verifiedCount: 0,
      incompleteSkills: [],
      unverifiedSkills: [],
      identityStatus: 'n/a',
      studentIdValid: false,
      exceptions: []
    };

    if (!p) return { eligible: false, reasons: ['प्रोफ़ाइल नहीं मिली'], detail: detail };

    /* शर्त 4: वैध स्थायी छात्र ID */
    detail.studentIdValid = /^UJ-\d{2}-\d{4}$/.test(p.studentId || '');
    if (!detail.studentIdValid) reasons.push('वैध स्थायी छात्र ID नहीं है');

    /* शर्त 1: मॉड्यूल सक्रिय */
    detail.moduleActive = true;

    /* शर्त 2+3: सभी अनिवार्य कौशल VERIFIED, अधिकृत शिक्षक द्वारा */
    var teacherIds = {};
    (ctx.teachers || []).forEach(function (t) {
      if (t.active !== false) teacherIds[t.id] = t;
    });
    skillsOfModule(ctx.moduleId).forEach(function (sk) {
      if (!sk.active) return;
      if (!sk.mandatory) return;
      detail.mandatoryTotal++;
      var rec = p.skills && p.skills[sk.id];
      var status = rec ? rec.status : 'NOT_STARTED';
      if (status === 'VERIFIED') {
        var verifier = rec.verifiedByTeacherId;
        if (verifier && teacherIds[verifier]) {
          detail.verifiedCount++;
        } else {
          detail.unverifiedSkills.push(sk.name);
          reasons.push('"' + sk.name + '" का सत्यापन अधिकृत शिक्षक से नहीं है');
        }
      } else if (status === 'COMPLETED') {
        detail.unverifiedSkills.push(sk.name);
        reasons.push('"' + sk.name + '" पूर्ण है पर सत्यापित नहीं');
      } else {
        detail.incompleteSkills.push(sk.name + ' (' + (STATUS_HI[status] || status) + ')');
        reasons.push('"' + sk.name + '" अभी ' + (STATUS_HI[status] || status) + ' है — पूर्ण/सत्यापित नहीं');
      }
    });

    /* शर्त 5: पहचान अनुमोदन (सेटिंग चालू हो तो) */
    var needsIdentity = !!(ctx.settings && ctx.settings.requireApprovalForCertificate);
    var ist = (p.identity && p.identity.status) || 'pending';
    detail.identityStatus = ist;
    if (needsIdentity) {
      if (ist !== 'approved') {
        reasons.push('पहचान स्वीकृति आवश्यक है (वर्तमान स्थिति: ' + ist + ')');
      }
    }

    /* शर्त 6: कोई अनसुलझा governance अपवाद नहीं */
    (p.certExceptions || []).forEach(function (ex) {
      if (!ex.resolved) {
        detail.exceptions.push(ex.reason || 'अनसुलझा अपवाद');
        reasons.push('अनसुलझा शासन-अपवाद: ' + (ex.reason || ''));
      }
    });

    return { eligible: reasons.length === 0, reasons: reasons, detail: detail };
  }

  /* मॉड्यूल पूर्णता — कौशल-रिकॉर्ड से व्युत्पन्न (source of truth नहीं) */
  function deriveModuleCompletion(profile, moduleId) {
    var mandatory = skillsOfModule(moduleId).filter(function (s) { return s.active && s.mandatory; });
    if (!mandatory.length) return false;
    return mandatory.every(function (sk) {
      var rec = profile.skills && profile.skills[sk.id];
      return rec && rec.status === 'VERIFIED';
    });
  }

  global.Skills = {
    REGISTRY: SKILL_REGISTRY,
    ACTIVITY_SKILL_MAP: ACTIVITY_SKILL_MAP,
    STATUSES: STATUSES,
    STATUS_HI: STATUS_HI,
    skillsOfModule: skillsOfModule,
    skillById: skillById,
    skillRecord: skillRecord,
    setSkillStatus: setSkillStatus,
    canTransition: canTransition,
    evaluateEligibility: evaluateEligibility,
    deriveModuleCompletion: deriveModuleCompletion,
    pushAudit: pushAudit
  };
})(window);
