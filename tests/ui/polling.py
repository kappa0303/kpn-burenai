"""Measure short polling windows against the running synthetic Web/HTTP fixture."""
from collections import Counter
import json
import os

from playwright.sync_api import expect, sync_playwright
from extension import consent, explain
from meeting import button, create_room, open_controls


def join(host, guest, link, code, index):
    guest.goto(link)
    guest.get_by_label('参加コード').fill(code)
    guest.get_by_label('表示名').fill(f'合成参加者 {index}')
    guest.get_by_label('説明を確認し、参加に同意します').check()
    button(guest, '参加を申請').click()
    button(host, '承認').click()
    expect(guest.get_by_role('heading', name='合成ポーリング測定')).to_be_visible(timeout=15_000)


def record(counter, request):
    if request.method == 'GET' and '/api/rooms/' in request.url:
        counter[request.url.split('?')[0].rsplit('/', 1)[-1]] += 1


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('KPN_CHROMIUM', pw.chromium.executable_path),
                                     args=['--no-sandbox'])
        host, *guests = pages = [browser.new_page() for _ in range(4)]
        link, code = create_room(host, '合成ポーリング測定')
        for index, guest in enumerate(guests, 1):
            join(host, guest, link, code, index)
        button(host, '担当者を指定').click()
        for page in pages:
            consent(page)
        explain(host)
        button(host, '会議を開始').click()
        for page in pages:
            expect(page.locator('.statuses').get_by_text('会議中')).to_be_visible(timeout=15_000)

        counts = [Counter() for _ in pages]
        for count, page in zip(counts, pages):
            page.on('request', lambda request, counter=count: record(counter, request))

        def measure(label, duration_ms):
            for count in counts:
                count.clear()
            host.wait_for_timeout(duration_ms)
            print(json.dumps({'stage': label, 'durationMs': duration_ms, 'requestsByDevice': counts}), flush=True)

        measure('visible', 17_000)
        for guest in guests:
            guest.evaluate("""() => {
              Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
              document.dispatchEvent(new Event('visibilitychange'));
            }""")
        measure('host-visible-guests-hidden-simulated', 17_000)
        for guest in guests:
            guest.evaluate("""() => {
              delete document.hidden;
              document.dispatchEvent(new Event('visibilitychange'));
            }""")
        guests[0].context.set_offline(True)
        measure('guest1-offline', 7_000)
        guests[0].context.set_offline(False)
        expect(guests[0].get_by_text('接続済み', exact=False).first).to_be_visible()

        open_controls(host)
        button(host, '会議を終了').click()
        button(host, '確認して実行').click()
        for page in pages:
            expect(page.locator('.statuses').get_by_text('終了')).to_be_visible(timeout=15_000)
        measure('ended', 17_000)
        browser.close()


if __name__ == '__main__':
    main()
