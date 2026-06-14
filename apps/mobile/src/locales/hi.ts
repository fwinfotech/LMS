import type { en } from './en';

/** Hindi resources mirror the English key tree (typed against `en`). */
export const hi: typeof en = {
  app: {
    title: 'वीडियोमीट',
    tagline: 'आपके संगठन के लिए सुरक्षित वीडियो मीटिंग',
  },
  health: {
    label: 'सेवा स्थिति',
    checking: 'सेवा स्थिति जाँची जा रही है…',
    up: 'API स्वस्थ है — {{time}}',
    down: 'API उपलब्ध नहीं है',
  },
  common: {
    loading: 'लोड हो रहा है…',
    submit: 'सबमिट करें',
    cancel: 'रद्द करें',
    retry: 'फिर से प्रयास करें',
    signout: 'साइन आउट',
    back: 'वापस',
  },
  nav: {
    home: 'होम',
    join: 'शामिल हों',
    auth: 'साइन इन',
  },
  auth: {
    title: 'साइन इन',
    subtitle: 'जारी रखने के लिए अपने वीडियोमीट खाते का उपयोग करें',
    email: 'ईमेल',
    password: 'पासवर्ड',
    signIn: 'साइन इन करें',
  },
  home: {
    title: 'होम',
    welcome: 'वीडियोमीट में आपका स्वागत है',
    description: 'आपकी मीटिंग और सत्र यहाँ दिखाई देंगे।',
  },
  join: {
    title: 'मीटिंग में शामिल हों',
    description: 'सत्र में शामिल होने के लिए जॉइन लिंक या कोड दर्ज करें।',
    placeholder: 'जॉइन लिंक या कोड',
    action: 'शामिल हों',
  },
  errors: {
    forbidden: 'आपके पास ऐसा करने की अनुमति नहीं है।',
    conflict: 'यह क्रिया वर्तमान स्थिति से टकराती है।',
    unknown: 'कुछ गलत हो गया। कृपया पुनः प्रयास करें।',
  },
};
