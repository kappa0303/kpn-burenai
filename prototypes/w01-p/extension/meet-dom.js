// Candidate DOM attributes from the W01 evidence. Meet does not promise their stability.
(() => {
  const regionSelector = 'div[jsname="dsyhDe"]';
  const rowSelector = 'div[jsname="tgaKEf"]';
  const speakerSelector = '.NWpY1d';
  const textSelector = 'div[jsname="YSxPC"]';
  const hiddenSelector = '[hidden], [aria-hidden="true"], [inert]';
  const blockedDescendant = 'input, textarea, button, a, script, style, [contenteditable], [hidden], [aria-hidden="true"]';
  class LayoutError extends Error {
    constructor(code, detail) {
      super(code);
      this.detail = detail;
    }
  }
  const error = (code, detail) => { throw new LayoutError(code, detail); };
  const unknown = detail => error('unknown-layout', detail);

  function isHidden(node) {
    const { display, visibility } = node.ownerDocument.defaultView.getComputedStyle(node);
    return display === 'none' || visibility === 'hidden' || Boolean(node.closest(hiddenSelector));
  }

  function identify(document) {
    const regions = document.querySelectorAll(regionSelector);
    if (!regions.length) error('missing-region', 'no-region');
    if (regions.length > 1) error('ambiguous-region', 'multiple-regions');
    if (isHidden(regions[0])) error('missing-region', 'hidden-region');
    return regions[0];
  }

  function shape(region) {
    const rows = Array.from(region.querySelectorAll(rowSelector));
    if (rows.length > 100) error('row-limit', 'too-many-rows');
    if (rows.some(row => row.parentElement?.closest(rowSelector))) unknown('nested-rows');
    if (Array.from(region.querySelectorAll(textSelector)).some(node => !node.closest(rowSelector))) {
      unknown('body-outside-row');
    }
    if (!rows.length && region.textContent.trim()) unknown('region-content-without-rows');
    return rows.filter(key => !key.closest(hiddenSelector)).map(key => {
      const speakers = key.querySelectorAll(speakerSelector);
      const texts = key.querySelectorAll(textSelector);
      if (speakers.length > 1) unknown('multiple-speakers-in-row');
      if (texts.length > 1) unknown('multiple-bodies-in-row');
      if (speakers[0] && texts[0] && (speakers[0].contains(texts[0]) || texts[0].contains(speakers[0]))) {
        unknown('speaker-body-overlap');
      }
      if (!texts.length && Array.from(key.childNodes).some(node =>
        node !== speakers[0] && node.textContent.trim())) unknown('row-content-without-body');
      if ([speakers[0], texts[0]].some(node => node?.querySelector(blockedDescendant))) {
        unknown('blocked-candidate-descendant');
      }
      return {
        key,
        speaker: speakers[0]?.closest(hiddenSelector) ? undefined : speakers[0],
        body: texts[0]?.closest(hiddenSelector) ? undefined : texts[0]
      };
    });
  }

  // Every string emitted from the DOM is mapped to a fixed vocabulary.
  const selectors = { region: regionSelector, row: rowSelector, speaker: speakerSelector, body: textSelector };
  const safeTags = new Set(['div', 'span', 'p', 'section', 'article', 'ul', 'ol', 'li', 'br', 'img', 'svg', 'path',
    'button', 'a', 'input', 'textarea', 'script', 'style', 'strong', 'em', 'b', 'i']);
  const safeRoles = new Set(['region', 'log', 'status', 'group', 'list', 'listitem', 'presentation', 'none']);

  function sample(region) {
    const elements = [];
    let truncated = false;
    function walk(node, parent, depth) {
      if (elements.length >= 80 || depth > 8) {
        truncated = true;
        return;
      }
      const index = elements.length;
      const role = node.getAttribute('role');
      elements.push({
        parent,
        tag: safeTags.has(node.localName) ? node.localName : 'other',
        // Matches expose only the static selector IDs. No attribute values are serialized.
        matches: Object.keys(selectors).filter(key => node.matches(selectors[key])),
        role: safeRoles.has(role) ? role : role === null ? null : 'other',
        hiddenBySampledStylesOrMarkers: isHidden(node) || (parent !== null && elements[parent].hiddenBySampledStylesOrMarkers)
      });
      for (const child of node.children) {
        if (elements.length >= 80) {
          truncated = true;
          break;
        }
        walk(child, index, depth + 1);
        if (depth === 8) break;
      }
    }
    walk(region, null, 0);
    return {
      counts: Object.fromEntries(Object.entries(selectors).map(([key, selector]) =>
        [key, Number(region.matches(selector)) + region.querySelectorAll(selector).length])),
      elements,
      truncated
    };
  }

  function diagnose(document) {
    const candidates = document.querySelectorAll(regionSelector);
    let validation = { issue: null, detail: null };
    try {
      shape(identify(document));
    } catch (failure) {
      if (!(failure instanceof LayoutError)) throw failure;
      validation = { issue: failure.message, detail: failure.detail };
    }
    return {
      validation,
      candidateCount: candidates.length,
      candidatesTruncated: candidates.length > 3,
      candidates: Array.from({ length: Math.min(3, candidates.length) }, (_, index) => sample(candidates[index]))
    };
  }

  globalThis.W01MeetDOM = {
    identify, diagnose, LayoutError,
    keys: region => shape(region).map(row => row.key),
    read: (region, isExcluded) => shape(region).map(({ key, speaker, body }) => ({
      key,
      text: isExcluded(key) ? '' : body?.textContent.trim() ?? '',
      name: isExcluded(key) ? null : speaker?.textContent.trim() || null
    }))
  };
})();
