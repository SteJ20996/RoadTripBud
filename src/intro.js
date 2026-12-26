// Runs before the app, which is large: settles the language and says what is on its way. The first that applies is the language a page of the
// site leads here with (#go?lang=ja), the one used last time, or the browser's when it is one of the nine; English when it is
// another one, and Simplified Chinese when the browser does not say (some in-app browsers name none, or only 'und' or 'C').
(() => {
  const root = document.documentElement, lines = [...document.querySelectorAll('#intro p')], ids = lines.map(p => p.dataset.lang);
  let saved;
  try { saved = JSON.parse(localStorage.getItem('sjrt01_state')).lang; } catch { /* a first visit */ }
  const browser = () => {
    const said = [...(navigator.languages || []), navigator.language].filter(l => /^(?!und|mul|zxx|mis)[a-z]{2,3}([-_]|$)/i.test(l || ''));
    if (!said.length) return 'zh-CN';
    for (const l of said) {
      if (/^zh/i.test(l)) return /hant|-(tw|hk|mo)\b/i.test(l) ? 'zh-TW' : 'zh-CN';
      const id = ids.find(x => x.slice(0, 2) === l.slice(0, 2).toLowerCase());
      if (id) return id;
    }
    return 'en';
  };
  const lang = [/^#go\?(?:.*&)?lang=([\w-]+)/.exec(location.hash)?.[1], saved].find(l => ids.includes(l)) || browser();
  root.dataset.lang = lang;
  for (const p of lines) { p.hidden = p.dataset.lang !== lang; if (!p.hidden) root.lang = p.lang; }
  root.dir = lang === 'ar' ? 'rtl' : 'ltr';
})();
