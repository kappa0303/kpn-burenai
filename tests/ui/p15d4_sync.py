"""Run against the built static demo: KPN_DEMO_URL=http://127.0.0.1:4177/ python tests/ui/p15d4_sync.py."""
import os
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import expect, sync_playwright

BASE = os.environ.get('KPN_DEMO_URL', 'http://127.0.0.1:4177/')


def operator(context):
    page = context.new_page()
    page.goto(BASE)
    page.locator('.meeting-menu > summary').click()
    page.locator('.demo-operations > summary').click()
    page.locator('.demo-progress > summary').click()
    page.get_by_role('button', name='自動進行を停止', exact=True).click()
    page.locator('.meeting-operations > summary').click()
    page.get_by_role('button', name='会議を開始', exact=True).click()
    page.locator('.display-options > summary').click()
    page.locator('.display-target > summary').filter(has_text='共有表示').click()
    with context.expect_page() as opened:
        page.get_by_role('link', name='共有表示（別タブ）').click()
    view = opened.value
    expect(view.get_by_text('同一ブラウザの合成会議と接続中')).to_be_visible()
    return page, view


def main():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get('KPN_CHROMIUM', '/usr/bin/chromium'), args=['--no-sandbox'])
        context = browser.new_context(viewport={'width': 1280, 'height': 720})
        a, av = operator(context)
        b, bv = operator(context)
        a_session = parse_qs(urlparse(av.url).query)['session'][0]
        b_session = parse_qs(urlparse(bv.url).query)['session'][0]
        assert a_session != b_session
        a.locator('.demo-operations > summary').click()
        a.get_by_role('button', name='次の展開へ').click()
        expect(av.get_by_text('白ホール案で進め、空き状況を確認します。')).to_be_visible()
        expect(bv.get_by_text('青ホールと白ホールの収容人数を比較します。')).to_be_visible()
        av.reload()
        expect(av.get_by_text('白ホール案で進め、空き状況を確認します。')).to_be_visible()
        av.evaluate('''session => {
          const bus = new BroadcastChannel('kpn-synthetic-v1-' + session);
          bus.postMessage({kind:'snapshot', session, sequence:999999, stage:0, state:'active',
            agenda:[], updatedAt:Date.now(), privateChat:'must-not-appear'}); bus.close();
        }''', a_session)
        av.wait_for_timeout(300)
        expect(av.get_by_text('白ホール案で進め、空き状況を確認します。')).to_be_visible()
        assert av.get_by_text('must-not-appear').count() == 0
        a.once('dialog', lambda dialog: dialog.accept())
        a.get_by_role('button', name='デモをリセット').click()
        expect(av.get_by_text('未接続 · 操作タブから開き直してください')).to_be_visible()
        expect(bv.get_by_text('同一ブラウザの合成会議と接続中')).to_be_visible()
        b.close()
        expect(bv.get_by_text('未接続 · 操作タブから開き直してください')).to_be_visible()
        context.close()
        browser.close()
    print('P15-D4 browser sync checks passed')


if __name__ == '__main__':
    main()
