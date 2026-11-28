import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

const source = await readFile(new URL('../extension/meet-dom.js', import.meta.url), 'utf8');
const region = children => `<div jsname="dsyhDe">${children}</div>`;
const row = children => `<div jsname="tgaKEf">${children}</div>`;
const body = '<div jsname="YSxPC">合成字幕</div>';
const speaker = '<span class="NWpY1d">あなた</span>';

for (const [detail, markup] of [
  ['nested-rows', region(row(row(body)))],
  ['body-outside-row', region(body)],
  ['region-content-without-rows', region('<span>合成字幕</span>')],
  ['multiple-speakers-in-row', region(row(speaker + speaker + body))],
  ['multiple-bodies-in-row', region(row(body + body))],
  ['speaker-body-overlap', region(row(`<span class="NWpY1d">${body}</span>`))],
  ['row-content-without-body', region(row(speaker + '<span>合成字幕</span>'))],
  ['blocked-candidate-descendant', region(row('<div jsname="YSxPC"><a>合成リンク</a></div>'))]
]) {
  test(`P3 安全停止と構造診断 ${detail}`, () => {
    const { window } = new JSDOM(markup, { runScripts: 'outside-only' });
    try {
      window.eval(source);
      const { identify, keys, read, diagnose } = window.W01MeetDOM;
      const candidate = identify(window.document);
      for (const reject of [() => keys(candidate), () => read(candidate, () => false)]) {
        assert.throws(reject, error => error.message === 'unknown-layout' && error.detail === detail);
      }
      const report = diagnose(window.document);
      assert.equal(report.validation.issue, 'unknown-layout');
      assert.equal(report.validation.detail, detail);
      assert.equal(report.candidateCount, 1);
    } finally {
      window.close();
    }
  });
}

test('P3 構造診断の件数・階層・表示状態と厳格な出力制限', () => {
  const { window } = new JSDOM(`
    <p class="NWpY1d">OUTSIDE_PRIVATE_CHAT</p>
    <div jsname="dsyhDe" role="region" aria-label="PRIVATE_PERSON">
      <div jsname="tgaKEf">
        <span class="NWpY1d PRIVATE_CLASS" role="PRIVATE@example.invalid">PRIVATE_NAME</span>
        <div jsname="YSxPC"><span hidden data-token="PRIVATE_TOKEN">PRIVATE_CAPTION</span></div>
        <private-tag jsname="PRIVATE_JSNAME" href="https://meet.google.com/abc-defg-hij">秘密</private-tag>
      </div>
    </div>`, { runScripts: 'outside-only', url: 'https://meet.google.com/abc-defg-hij' });
  try {
    window.eval(source);
    const { candidates: [candidate] } = window.W01MeetDOM.diagnose(window.document);
    assert.deepEqual(JSON.parse(JSON.stringify(candidate.counts)), { region: 1, row: 1, speaker: 1, body: 1 });
    assert.equal(candidate.elements[0].role, 'region');
    assert.equal(candidate.elements[2].parent, 1);
    assert.equal(candidate.elements[3].parent, 1);
    assert.equal(candidate.elements[4].hiddenBySampledStylesOrMarkers, true);
    assert.equal(candidate.elements[5].tag, 'other');
    assert.doesNotMatch(JSON.stringify(candidate), /PRIVATE|private-tag|秘密|abc-defg-hij|example\.invalid/);
    const root = window.document.querySelector('[jsname="dsyhDe"]');
    root.append(...Array.from({ length: 90 }, () => window.document.createElement('span')));
    const capped = window.W01MeetDOM.diagnose(window.document).candidates[0];
    assert.equal(capped.truncated, true);
    assert.equal(capped.elements.length, 80);
  } finally {
    window.close();
  }
});

const structuralRow = text => `<div><div><img><div>${speaker}</div></div><div>${text}</div></div>`;
const inner = children => `<div role="region">${children}</div>`;

for (const [detail, content, mode] of [
  ['competing-layouts', row(body) + inner(structuralRow('合成字幕')), 'conflicting'],
  ['structural-inner-region', inner(structuralRow('合成字幕')) + inner(''), 'role-region-siblings'],
  ['structural-speaker-path', inner(`<div>${speaker}<div>合成字幕</div></div>`), 'role-region-siblings'],
  ['structural-unsafe-candidate', inner(structuralRow('<button>操作</button>')), 'role-region-siblings'],
  ['structural-unclassified-content', inner(structuralRow('合成字幕') + '<div>説明やチャット</div>'), 'role-region-siblings'],
  ['structural-unclassified-content', inner('<div>話者のない行</div>'), 'role-region-siblings']
]) {
  test(`P4 曖昧な構造を拒否 ${detail}`, () => {
    const { window } = new JSDOM(region(content), { runScripts: 'outside-only' });
    try {
      window.eval(source);
      const { identify, read, diagnose } = window.W01MeetDOM;
      const root = identify(window.document);
      assert.throws(() => read(root, () => false), error => error.detail === detail);
      const { validation } = diagnose(window.document);
      assert.equal(validation.detail, detail);
      assert.equal(validation.mode, mode);
      assert.equal(validation.matchedRows, 0);
      assert.doesNotMatch(JSON.stringify(diagnose(window.document)), /合成字幕|説明やチャット|話者のない行/);
    } finally {
      window.close();
    }
  });
}

test('P4 内部 role があっても既知マーカーだけを持つ旧行は旧方式で読む', () => {
  const { window } = new JSDOM(region(inner(row(speaker + body))), { runScripts: 'outside-only' });
  try {
    window.eval(source);
    const { identify, read, diagnose } = window.W01MeetDOM;
    const [entry] = read(identify(window.document), () => false);
    assert.equal(entry.name, 'あなた');
    assert.equal(entry.text, '合成字幕');
    assert.equal(diagnose(window.document).validation.mode, 'legacy-markers');
  } finally {
    window.close();
  }
});
