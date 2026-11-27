// Candidate DOM attributes from the W01 evidence. Meet does not promise their stability.
(() => {
  const regionSelector = 'div[jsname="dsyhDe"]';
  const rowSelector = 'div[jsname="tgaKEf"]';
  const speakerSelector = '.NWpY1d';
  const textSelector = 'div[jsname="YSxPC"]';
  const error = code => { throw new Error(code); };

  function identify(document) {
    const regions = document.querySelectorAll(regionSelector);
    if (regions.length !== 1) error(regions.length ? 'ambiguous-region' : 'missing-region');
    return regions[0];
  }

  function shape(region) {
    const rows = Array.from(region.querySelectorAll(rowSelector));
    if (rows.length > 100) error('row-limit');
    if (rows.some(row => row.parentElement?.closest(rowSelector)) ||
        Array.from(region.querySelectorAll(textSelector)).some(node => !node.closest(rowSelector))) {
      error('unknown-layout');
    }
    if (!rows.length && region.textContent.trim()) error('unknown-layout');
    return rows.map(key => {
      const speakers = key.querySelectorAll(speakerSelector);
      const texts = key.querySelectorAll(textSelector);
      if (speakers.length > 1 || texts.length > 1 ||
          (speakers[0] && texts[0] && (speakers[0].contains(texts[0]) || texts[0].contains(speakers[0])))) {
        error('unknown-layout');
      }
      if (!texts.length && Array.from(key.childNodes).some(node =>
        node !== speakers[0] && node.textContent.trim())) error('unknown-layout');
      return { key, speaker: speakers[0], body: texts[0] };
    });
  }

  globalThis.W01MeetDOM = {
    identify,
    keys: region => shape(region).map(row => row.key),
    read: (region, excluded) => shape(region).map(({ key, speaker, body }) => ({
      key,
      text: excluded.has(key) ? '' : body?.textContent.trim() ?? '',
      name: excluded.has(key) ? null : speaker?.textContent.trim() || null
    }))
  };
})();
