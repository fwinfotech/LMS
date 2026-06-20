import type { NotificationKind } from '@repo/database';

/**
 * T012 — the safe built-in default templates (en + hi) + the bounded placeholder
 * set + per-kind optional/required classification + the per-vertical recommended
 * lead-time table (presentation only). A built-in exists for EVERY kind/state, so
 * rendering NEVER fails (FR-015/SC-005) — the render order is org-row → built-in
 * for locale → built-in English.
 *
 * V2 deferrals recorded here at the seam: SMS/PUSH channels (India SMS DLT
 * compliance is a V2 requirement, not built); rich/HTML bodies; a visual template
 * designer. MVP/V1 is plain subject/body with bounded `{{placeholders}}`.
 */

/** The two product locales. Unresolved → falls back to English (FR-005). */
export const NOTIFICATION_LOCALES = ['en', 'hi'] as const;
export type NotificationLocale = (typeof NOTIFICATION_LOCALES)[number];

/** The DEFAULT_LOCALE used for every fallback (FR-005). */
export const DEFAULT_LOCALE: NotificationLocale = 'en';

/**
 * The bounded, fixed placeholder set. No free-form interpolation, no nested
 * expressions — deterministic + injection-safe. An unknown placeholder in an
 * authored template is rejected at save time (422), never a render crash.
 */
export const BOUNDED_PLACEHOLDERS = [
  'participantName',
  'meetingTitle',
  'startTime',
  'joinUrl',
  'organizationName',
  'newStartTime',
  'hostName',
  'certificateUrl',
] as const;
export type BoundedPlaceholder = (typeof BOUNDED_PLACEHOLDERS)[number];

/** The reminder states (a `state` discriminator on the template, not a kind). */
export const REMINDER_STATES = ['STARTING_SOON', 'JOIN_NOW'] as const;
export type ReminderState = (typeof REMINDER_STATES)[number];

/** The single implicit state for every non-reminder kind. */
export const DEFAULT_STATE = 'DEFAULT';

/**
 * The valid `state` values for a kind. MEETING_REMINDER has the two reminder
 * states; every other kind has only DEFAULT.
 */
export function validStatesForKind(kind: NotificationKind): readonly string[] {
  return kind === 'MEETING_REMINDER'
    ? [...REMINDER_STATES]
    : [DEFAULT_STATE];
}

/**
 * Optional vs required (R12). OPTIONAL kinds under a "do not contact" preference
 * are SUPPRESSED-with-reason; REQUIRED (compliance/notable) kinds still deliver
 * (the documented safe default — never silently drop a required notice).
 */
export function isOptionalKind(kind: NotificationKind): boolean {
  return kind === 'NO_SHOW_FOLLOW_UP' || kind === 'FEEDBACK_REQUEST';
}

interface BuiltinEntry {
  readonly subject: string;
  readonly body: string;
}

type LocaleEntries = Record<NotificationLocale, BuiltinEntry>;

/** A built-in default keyed by `${kind}:${state}`. */
const BUILTINS: Record<string, LocaleEntries> = {
  'MEETING_REMINDER:STARTING_SOON': {
    en: {
      subject: 'Reminder: {{meetingTitle}} starts soon',
      body: 'Hi {{participantName}}, your meeting "{{meetingTitle}}" with {{organizationName}} starts at {{startTime}}. Please prepare and join here: {{joinUrl}}',
    },
    hi: {
      subject: 'अनुस्मारक: {{meetingTitle}} जल्द शुरू होगी',
      body: 'नमस्ते {{participantName}}, {{organizationName}} के साथ आपकी मीटिंग "{{meetingTitle}}" {{startTime}} बजे शुरू होगी। कृपया तैयारी करें और यहाँ शामिल हों: {{joinUrl}}',
    },
  },
  'MEETING_REMINDER:JOIN_NOW': {
    en: {
      subject: 'Starting now: {{meetingTitle}}',
      body: 'Hi {{participantName}}, "{{meetingTitle}}" is starting now. Join here: {{joinUrl}}',
    },
    hi: {
      subject: 'अभी शुरू हो रही है: {{meetingTitle}}',
      body: 'नमस्ते {{participantName}}, "{{meetingTitle}}" अभी शुरू हो रही है। यहाँ शामिल हों: {{joinUrl}}',
    },
  },
  'MEETING_CANCELLED:DEFAULT': {
    en: {
      subject: 'Cancelled: {{meetingTitle}}',
      body: 'Hi {{participantName}}, your meeting "{{meetingTitle}}" scheduled for {{startTime}} has been cancelled.',
    },
    hi: {
      subject: 'रद्द: {{meetingTitle}}',
      body: 'नमस्ते {{participantName}}, {{startTime}} बजे निर्धारित आपकी मीटिंग "{{meetingTitle}}" रद्द कर दी गई है।',
    },
  },
  'MEETING_RESCHEDULED:DEFAULT': {
    en: {
      subject: 'Rescheduled: {{meetingTitle}}',
      body: 'Hi {{participantName}}, "{{meetingTitle}}" has been moved to {{newStartTime}}. Join here when it starts: {{joinUrl}}',
    },
    hi: {
      subject: 'पुनर्निर्धारित: {{meetingTitle}}',
      body: 'नमस्ते {{participantName}}, "{{meetingTitle}}" को {{newStartTime}} पर स्थानांतरित कर दिया गया है। शुरू होने पर यहाँ शामिल हों: {{joinUrl}}',
    },
  },
  'SOMEONE_WAITING:DEFAULT': {
    en: {
      subject: 'Someone is waiting for {{meetingTitle}}',
      body: 'Hi {{hostName}}, a participant is waiting in the lobby for "{{meetingTitle}}". Admit them here: {{joinUrl}}',
    },
    hi: {
      subject: '{{meetingTitle}} के लिए कोई प्रतीक्षा कर रहा है',
      body: 'नमस्ते {{hostName}}, "{{meetingTitle}}" के लिए एक प्रतिभागी लॉबी में प्रतीक्षा कर रहा है। उन्हें यहाँ प्रवेश दें: {{joinUrl}}',
    },
  },
  'RECORDING_STARTED:DEFAULT': {
    en: {
      subject: 'Recording started: {{meetingTitle}}',
      body: 'Hi {{participantName}}, recording has started for "{{meetingTitle}}".',
    },
    hi: {
      subject: 'रिकॉर्डिंग शुरू हुई: {{meetingTitle}}',
      body: 'नमस्ते {{participantName}}, "{{meetingTitle}}" की रिकॉर्डिंग शुरू हो गई है।',
    },
  },
  'NO_SHOW_FOLLOW_UP:DEFAULT': {
    en: {
      subject: 'We missed you at {{meetingTitle}}',
      body: 'Hi {{participantName}}, we missed you at "{{meetingTitle}}". Please reach out to {{organizationName}} to reschedule.',
    },
    hi: {
      subject: 'हमने आपको {{meetingTitle}} में याद किया',
      body: 'नमस्ते {{participantName}}, हमने आपको "{{meetingTitle}}" में याद किया। कृपया पुनर्निर्धारित करने के लिए {{organizationName}} से संपर्क करें।',
    },
  },
  'FEEDBACK_REQUEST:DEFAULT': {
    en: {
      subject: 'How was {{meetingTitle}}?',
      body: 'Hi {{participantName}}, we would love your feedback on "{{meetingTitle}}".',
    },
    hi: {
      subject: '{{meetingTitle}} कैसी रही?',
      body: 'नमस्ते {{participantName}}, हमें "{{meetingTitle}}" पर आपकी प्रतिक्रिया अच्छी लगेगी।',
    },
  },
  'CERTIFICATE_READY:DEFAULT': {
    en: {
      subject: 'Your certificate for {{meetingTitle}} is ready',
      body: 'Hi {{participantName}}, your certificate for "{{meetingTitle}}" is ready: {{certificateUrl}}',
    },
    hi: {
      subject: '{{meetingTitle}} के लिए आपका प्रमाणपत्र तैयार है',
      body: 'नमस्ते {{participantName}}, "{{meetingTitle}}" के लिए आपका प्रमाणपत्र तैयार है: {{certificateUrl}}',
    },
  },
  'BILLING_TRIAL_CONVERTED:DEFAULT': {
    en: {
      subject: 'Your {{organizationName}} trial is now active',
      body: 'Hi, your trial for {{organizationName}} has converted to a paid plan. Thank you.',
    },
    hi: {
      subject: 'आपका {{organizationName}} ट्रायल अब सक्रिय है',
      body: 'नमस्ते, {{organizationName}} के लिए आपका ट्रायल एक सशुल्क योजना में बदल गया है। धन्यवाद।',
    },
  },
  'BILLING_TRIAL_LAPSED:DEFAULT': {
    en: {
      subject: 'Your {{organizationName}} trial has ended',
      body: 'Hi, your trial for {{organizationName}} has ended. Choose a plan to continue.',
    },
    hi: {
      subject: 'आपका {{organizationName}} ट्रायल समाप्त हो गया है',
      body: 'नमस्ते, {{organizationName}} के लिए आपका ट्रायल समाप्त हो गया है। जारी रखने के लिए एक योजना चुनें।',
    },
  },
  'BILLING_PAYMENT_FAILED:DEFAULT': {
    en: {
      subject: 'Payment issue for {{organizationName}}',
      body: 'Hi, a payment for {{organizationName}} could not be processed. Please update your payment method.',
    },
    hi: {
      subject: '{{organizationName}} के लिए भुगतान समस्या',
      body: 'नमस्ते, {{organizationName}} के लिए भुगतान संसाधित नहीं हो सका। कृपया अपनी भुगतान विधि अपडेट करें।',
    },
  },
  'BILLING_PAYMENT_RECEIPT:DEFAULT': {
    en: {
      subject: 'Payment received for {{organizationName}}',
      body: 'Hi, we received your payment for {{organizationName}}. Thank you.',
    },
    hi: {
      subject: '{{organizationName}} के लिए भुगतान प्राप्त हुआ',
      body: 'नमस्ते, हमें {{organizationName}} के लिए आपका भुगतान प्राप्त हुआ। धन्यवाद।',
    },
  },
  'BILLING_SUBSCRIPTION_CANCELLED:DEFAULT': {
    en: {
      subject: 'Subscription cancelled for {{organizationName}}',
      body: 'Hi, the subscription for {{organizationName}} has been cancelled.',
    },
    hi: {
      subject: '{{organizationName}} के लिए सदस्यता रद्द',
      body: 'नमस्ते, {{organizationName}} के लिए सदस्यता रद्द कर दी गई है।',
    },
  },
  // Feature 022 — personal-data breach notices (DPDP s.8(6)). PII-minimized: the body
  // carries only the org name + the human reference + a contact direction — NEVER the
  // breach description body, the affected-data detail, or a principal-identity list.
  'BREACH_BOARD_NOTICE:DEFAULT': {
    en: {
      subject: 'Personal-data breach notification ({{reference}})',
      body: 'This is a personal-data breach notification under DPDP s.8(6) from {{organizationName}}. Incident reference: {{reference}}. Particulars of the breach are available on request through the secure incident record.',
    },
    hi: {
      subject: 'व्यक्तिगत-डेटा उल्लंघन अधिसूचना ({{reference}})',
      body: 'यह {{organizationName}} की ओर से DPDP s.8(6) के अंतर्गत एक व्यक्तिगत-डेटा उल्लंघन अधिसूचना है। घटना संदर्भ: {{reference}}। उल्लंघन का विवरण सुरक्षित घटना रिकॉर्ड के माध्यम से अनुरोध पर उपलब्ध है।',
    },
  },
  'BREACH_PRINCIPAL_NOTICE:DEFAULT': {
    en: {
      subject: 'Important: a personal-data incident may affect you ({{reference}})',
      body: 'Hi, {{organizationName}} is notifying you of a personal-data incident that may affect you (reference {{reference}}), as required under DPDP s.8(6). Please contact {{organizationName}} for guidance on protective steps.',
    },
    hi: {
      subject: 'महत्वपूर्ण: एक व्यक्तिगत-डेटा घटना आपको प्रभावित कर सकती है ({{reference}})',
      body: 'नमस्ते, {{organizationName}} आपको DPDP s.8(6) के अनुसार एक व्यक्तिगत-डेटा घटना (संदर्भ {{reference}}) के बारे में सूचित कर रहा है जो आपको प्रभावित कर सकती है। सुरक्षात्मक कदमों पर मार्गदर्शन के लिए कृपया {{organizationName}} से संपर्क करें।',
    },
  },
};

/**
 * Resolve the built-in default for a (kind, state, locale). Falls back to the
 * English built-in for the (kind, state) when the requested locale is missing.
 * Returns undefined only if the (kind, state) key itself is unknown (a programming
 * error — every valid kind/state has a built-in).
 */
export function builtinTemplate(
  kind: NotificationKind,
  state: string,
  locale: string,
): BuiltinEntry | undefined {
  const entries = BUILTINS[`${kind}:${state}`];
  if (entries === undefined) return undefined;
  if (locale === 'hi') return entries.hi;
  return entries.en;
}

/**
 * The per-vertical recommended reminder lead-time set (minutes before start),
 * presentation only — the admin UI shows it as a hint. The org's effective set is
 * stored in OrgMeetingDefaults.reminderOffsetsMinutes (002's source of truth).
 */
export const VERTICAL_RECOMMENDED_LEAD_TIMES: Record<string, readonly number[]> = {
  THERAPY: [1440, 60], // a day-before nudge + a same-day reminder
  EDUCATION: [1440, 15], // prepare-the-day-before + join-now
  LAW: [2880, 60], // two days ahead (documents) + same-day
  FITNESS: [120, 15], // a couple of hours + join-now
  GENERAL: [1440, 10],
};

/** Bounds the admin lead-time editor + the service validate against (R2). */
export const LEAD_TIME_MIN_MINUTES = 1;
export const LEAD_TIME_MAX_MINUTES = 43_200; // 30 days
export const LEAD_TIME_MAX_COUNT = 8;
