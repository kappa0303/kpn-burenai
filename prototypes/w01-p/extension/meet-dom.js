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
    const { display, visibility, opacity, contentVisibility } = node.ownerDocument.defaultView.getComputedStyle(node);
    return display === 'none' || visibility === 'hidden' || visibility === 'collapse' ||
      opacity === '0' || contentVisibility === 'hidden' || Boolean(node.closest(hiddenSelector));
  }

  function identify(document) {
    const regions = document.querySelectorAll(regionSelector);
    if (!regions.length) error('missing-region', 'no-region');
    if (regions.length > 1) error('ambiguous-region', 'multiple-regions');
    if (hiddenWithin(regions[0], document.documentElement)) error('missing-region', 'hidden-region');
    return regions[0];
  }

  function legacyRows(region) {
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

  const innerSelector = 'div[role="region"]';
  const controlSelector = 'button, [role="button"], input, textarea, select, a, script, style';
  const directText = node => Array.from(node.childNodes).filter(child => child.nodeType === 3);
  const hasDirectText = node => directText(node).some(child => /\S/.test(child.data));
  const div = node => node?.localName === 'div';

  function hiddenWithin(node, boundary) {
    for (let current = node; current; current = current.parentElement) {
      if (isHidden(current)) return true;
      if (current === boundary) break;
    }
    return false;
  }

  function hasUnclassifiedText(node, boundary, classified) {
    if (classified.has(node) || node.matches(controlSelector) || hiddenWithin(node, boundary)) return false;
    return hasDirectText(node) || Array.from(node.children).some(child =>
      hasUnclassifiedText(child, boundary, classified));
  }

  function findCandidates(region) {
    const innerRegions = Array.from(region.querySelectorAll(innerSelector))
      .filter(node => !hiddenWithin(node, region));
    const speakers = Array.from(region.querySelectorAll(speakerSelector))
      .filter(node => !hiddenWithin(node, region));
    return { innerRegions, speakers };
  }

  function structuralRows(region, { innerRegions, speakers }) {
    if (innerRegions.length !== 1 || innerRegions[0].parentElement !== region) {
      unknown('structural-inner-region');
    }
    const inner = innerRegions[0];
    if (speakers.length > 100) error('row-limit', 'too-many-rows');
    const rows = new Map();
    for (const speaker of speakers) {
      const label = speaker.parentElement;
      const header = label?.parentElement;
      const key = header?.parentElement;
      if (speaker.localName !== 'span' || !div(label) || !div(header) || !div(key) ||
          key.parentElement !== inner || rows.has(key) || speaker.children.length ||
          label.children.length !== 1 || hasDirectText(label) || hasDirectText(header) || hasDirectText(key)) {
        unknown('structural-speaker-path');
      }
      const headerChildren = Array.from(header.children).filter(node => !hiddenWithin(node, region));
      if (headerChildren.length !== 2 || headerChildren[0].localName !== 'img' || headerChildren[1] !== label) {
        unknown('structural-speaker-path');
      }
      const siblings = Array.from(key.children).filter(node => !hiddenWithin(node, region));
      const body = siblings[1];
      if (siblings.length !== 2 || siblings[0] !== header || !div(body)) unknown('structural-body-ambiguous');
      // The sampled body was a leaf div. Nested markup and semantic controls
      // need more evidence before their text can be treated as captions.
      if ([key, header, label, speaker, body].some(node =>
        node.matches(controlSelector) || node.hasAttribute('role') || node.isContentEditable ||
        node.hasAttribute('contenteditable') || node.hasAttribute('tabindex')) || body.children.length) {
        unknown('structural-unsafe-candidate');
      }
      rows.set(key, { key, speaker, body });
    }
    if (hasUnclassifiedText(region, region, rows)) unknown('structural-unclassified-content');
    return Array.from(rows.values());
  }

  function selectMode(region, { innerRegions, speakers }) {
    if (region.querySelector(rowSelector) || region.querySelector(textSelector)) {
      return innerRegions.length && speakers.some(node => !node.closest(rowSelector)) ?
        'conflicting' : 'legacy-markers';
    }
    return innerRegions.length ? 'role-region-siblings' : 'legacy-markers';
  }

  function resolve(region, candidates = findCandidates(region), mode = selectMode(region, candidates)) {
    if (mode === 'conflicting') unknown('competing-layouts');
    return mode === 'role-region-siblings' ? structuralRows(region, candidates) : legacyRows(region);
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
        hasDirectTextNode: directText(node).length > 0,
        hasNonWhitespaceDirectText: hasDirectText(node),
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
    let validation = { issue: null, detail: null, mode: null, matchedRows: 0, layoutCandidates: null };
    try {
      const region = identify(document);
      const signals = findCandidates(region);
      validation.layoutCandidates = {
        innerRegions: signals.innerRegions.length, visibleSpeakers: signals.speakers.length,
        legacyRows: region.querySelectorAll(rowSelector).length, legacyBodies: region.querySelectorAll(textSelector).length
      };
      validation.mode = selectMode(region, signals);
      validation.matchedRows = resolve(region, signals, validation.mode).length;
    } catch (failure) {
      if (!(failure instanceof LayoutError)) throw failure;
      Object.assign(validation, { issue: failure.message, detail: failure.detail });
    }
    return {
      validation,
      candidateCount: candidates.length,
      candidatesTruncated: candidates.length > 3,
      candidates: Array.from({ length: Math.min(3, candidates.length) }, (_, index) => sample(candidates[index]))
    };
  }

  function layout(region) {
    const candidates = findCandidates(region);
    const mode = selectMode(region, candidates);
    return { mode, keys: resolve(region, candidates, mode).map(row => row.key) };
  }

  function read(region, isExcluded, expectedMode) {
    const candidates = findCandidates(region);
    const mode = selectMode(region, candidates);
    const rows = resolve(region, candidates, mode);
    if (expectedMode && mode !== expectedMode) unknown('layout-changed');
    return rows.map(({ key, speaker, body }) => {
      if (isExcluded(key)) return { key, text: '', name: null };
      return { key, text: body?.textContent.trim() ?? '', name: speaker?.textContent.trim() || null };
    });
  }

  globalThis.W01MeetDOM = {
    identify, diagnose, LayoutError, layout,
    keys: region => layout(region).keys,
    read
  };
})();
