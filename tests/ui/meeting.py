"""Run with Playwright for Python and Chromium against Vite and tests/ui/server.ts."""
import os
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

BASE_URL = "http://127.0.0.1:5173/"
HOST = "host@example.invalid"
PASSWORD = os.environ.get("KPN_UI_PASSWORD", "synthetic-password")


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def open_controls(page):
    summary = page.locator(".controls > summary")
    if not page.locator(".controls").evaluate("(node) => node.open"):
        summary.click()


def create_room(page, title):
    page.goto(BASE_URL)
    page.get_by_label("合成アカウント").fill(HOST)
    page.get_by_label("合成パスワード").fill(PASSWORD)
    button(page, "ログイン").click()
    page.get_by_label("会議名", exact=True).fill(title)
    page.get_by_label("事前議題", exact=False).fill("会場\n参加費")
    button(page, "会議を作成").click()
    expect(page.get_by_role("heading", name=title)).to_be_visible()
    return page.get_by_label("招待リンク").input_value(), page.get_by_label("参加コード").input_value()


def ask_private(page, text):
    button(page, "個人").click()
    page.get_by_label("本人だけの質問", exact=True).fill(text)
    button(page, "個人の質問を送る").click()
    expect(page.get_by_text(text, exact=True)).to_be_visible()


def main():
    screenshot_dir = os.environ.get("KPN_UI_SCREENSHOTS")
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=os.environ.get("KPN_CHROMIUM", "/usr/bin/chromium"),
            args=["--no-sandbox"],
        )
        host_context = browser.new_context(viewport={"width": 1280, "height": 960})
        guest_context = browser.new_context(viewport={"width": 390, "height": 844})
        host = host_context.new_page()
        guest = guest_context.new_page()
        errors = []
        requests = []
        for page in (host, guest):
            page.set_default_timeout(15_000)
            page.on("pageerror", lambda error: errors.append(type(error).__name__))
        guest.on("request", lambda request: requests.append((request.url, request.post_data or "")))

        link, code = create_room(host, "交流会の準備")
        assert set(parse_qs(urlparse(link).query)) == {"room"}
        assert code not in link
        guest.goto(link)
        guest.get_by_label("参加コード").fill(code)
        guest.get_by_label("表示名").fill("合成参加者")
        guest.get_by_label("説明を確認し、参加に同意します").check()
        button(guest, "参加を申請").click()
        expect(guest.get_by_role("heading", name="主催者の承認待ち")).to_be_visible()
        expect(guest.get_by_text("会場の候補", exact=True)).to_have_count(0)
        button(host, "承認").click()
        expect(guest.get_by_role("heading", name="交流会の準備")).to_be_visible()
        assert any(url.endswith("/snapshot") for url, _ in requests)
        expect(button(host, "会議を開始")).to_be_disabled()

        button(host, "担当者を指定").click()
        expect(host.get_by_text("現在の担当者　主催者本人")).to_be_visible()
        button(host, "本人として同意する").click()
        expect(host.get_by_text("本人の同意　同意済み")).to_be_visible()
        host.get_by_label("字幕取得担当者として、全員に説明し同意を確認しました").check()
        button(host, "担当者の確認を登録").click()
        expect(host.get_by_text("担当者による説明確認　確認済み")).to_be_visible()
        expect(button(host, "会議を開始")).to_be_disabled()

        expect(guest.get_by_text("担当者による説明確認　確認済み")).to_be_visible(timeout=10_000)
        button(guest, "本人として同意する").click()
        expect(button(host, "会議を開始")).to_be_enabled(timeout=10_000)
        button(host, "会議を開始").click()
        expect(guest.locator(".statuses").get_by_text("会議中")).to_be_visible()
        expect(guest.get_by_text("取得未確認・担当端末を確認")).to_be_visible()
        assert any("/sync?after=" in url for url, _ in requests)

        open_controls(host)
        button(host, "一時停止").click()
        expect(guest.locator(".statuses").get_by_text("一時停止中")).to_be_visible()
        button(guest, "支援").click()
        expect(guest.get_by_text("AI利用停止中。", exact=False)).to_be_visible()
        expect(button(guest, "ここまでの整理")).to_be_disabled()
        expect(button(host, "会議を再開")).to_be_disabled()
        host.get_by_label("字幕取得担当者として、全員に説明し同意を確認しました").check()
        button(host, "担当者の確認を登録").click()
        button(host, "会議を再開").click()
        expect(guest.locator(".statuses").get_by_text("会議中")).to_be_visible()
        button(guest, "会議").click()

        # The same UI must remain usable from 320px through the desktop layout.
        for width in (320, 375, 390, 768, 1280):
            guest.set_viewport_size({"width": width, "height": 844})
            nav = ".mobile-nav" if width < 900 else ".desktop-nav"
            expect(guest.locator(nav)).to_be_visible()
            expect(guest.locator(".meeting-pane")).to_be_visible()
            if width >= 900:
                expect(guest.locator(".assist-pane")).to_be_visible()
                assert guest.locator(".assist-pane").bounding_box()["x"] > guest.locator(".meeting-pane").bounding_box()["x"]
            assert guest.evaluate("document.documentElement.scrollWidth === innerWidth"), width
            if screenshot_dir and width in (390, 1280):
                Path(screenshot_dir).mkdir(parents=True, exist_ok=True)
                guest.evaluate("window.scrollTo(0, 0)")
                guest.screenshot(path=str(Path(screenshot_dir) / f"phase2-{width}.png"))

        guest.set_viewport_size({"width": 390, "height": 844})
        support = button(guest, "支援")
        support.focus()
        guest.keyboard.press("Enter")
        expect(guest.get_by_role("heading", name="会議支援 Mock")).to_be_focused()
        guest.get_by_text("その他の支援（6）", exact=True).click()
        expect(guest.locator(".panel[data-panel='支援'] .feature-grid button")).to_have_count(10)
        button(guest, "ここまでの整理").click()
        expect(guest.get_by_text("会場は白ホール案で進めます。参加費は見積もり待ちです。")).to_be_visible()
        guest.get_by_text("Mockの回答状態を試す", exact=True).click()
        guest.get_by_label("次の質問の結果").select_option("budget")
        button(guest, "ここまでの整理").click()
        expect(guest.get_by_text("予算による利用制限 · AI Mock")).to_be_visible()
        guest.get_by_label("次の質問の結果").select_option("ready")

        private_text = "合成の本人限定質問"
        ask_private(guest, private_text)
        guest.get_by_label("本人だけの追加質問").fill("本人限定の未送信下書き")
        button(guest, "共有").click()
        expect(guest.get_by_label("全員に公開する質問")).to_have_value("")
        expect(guest.locator(".panel[data-panel='共有']").get_by_text(private_text, exact=True)).to_have_count(0)
        button(guest, "個人").click()
        expect(guest.get_by_label("本人だけの追加質問")).to_have_value("本人限定の未送信下書き")
        button(guest, "この結論だけを共有する").click()
        guest.get_by_label("公開される本文").fill("選択した合成本文だけ")
        button(guest, "確認して実行").click()
        expect(guest.get_by_text("選択した合成本文だけ", exact=True)).to_be_visible()
        expect(guest.locator(".panel[data-panel='共有']").get_by_text("根拠となる発言（合成）")).to_have_count(0)

        guest_context.set_offline(True)
        expect(guest.get_by_text("接続確認中・操作停止")).to_be_visible()
        expect(button(guest, "公開前に確認する")).to_be_disabled()
        guest_context.set_offline(False)
        expect(guest.get_by_text("接続済み", exact=False).first).to_be_visible()
        assert all(private_text not in url + body and "本人限定の未送信下書き" not in url + body for url, body in requests)
        assert guest.evaluate("localStorage.length === 0 && sessionStorage.length === 0")

        # A different credential in the same browser must never inherit the current view.
        saved_cookies = guest_context.cookies(BASE_URL + "api")
        assert saved_cookies
        login = guest_context.request.post(BASE_URL + "api/auth/login",
            headers={"Origin": BASE_URL.rstrip("/")}, data={"email": HOST, "password": PASSWORD})
        assert login.ok
        expect(guest.get_by_role("heading", name="会議は利用できません")).to_be_visible(timeout=10_000)
        expect(guest.get_by_text(private_text, exact=True)).to_have_count(0)
        button(guest, "入口に戻る").click()
        button(guest, "同じ端末で再接続").click()
        expect(guest.get_by_text("主催者操作・同意", exact=True)).to_be_visible()
        button(guest, "個人").click()
        expect(guest.get_by_label("本人だけの質問", exact=True)).to_have_value("")
        guest_context.add_cookies(saved_cookies)
        expect(guest.get_by_role("heading", name="会議は利用できません")).to_be_visible(timeout=10_000)
        button(guest, "入口に戻る").click()
        button(guest, "同じ端末で再接続").click()
        expect(guest.get_by_role("heading", name="交流会の準備")).to_be_visible()
        ask_private(guest, "会議切替で破棄する合成質問")

        second_host = browser.new_page()
        second_link, _ = create_room(second_host, "別の合成会議")
        other_id = parse_qs(urlparse(second_link).query)["room"][0]
        button(guest, "入口に戻る・会議切替").click()
        guest.get_by_label("会議ID").fill(other_id)
        button(guest, "同じ端末で再接続").click()
        expect(guest.get_by_text("資格が失効したか、認証情報が正しくありません。")).to_be_visible()
        expect(guest.get_by_text("会議切替で破棄する合成質問", exact=True)).to_have_count(0)
        guest.get_by_label("会議ID").fill(parse_qs(urlparse(link).query)["room"][0])
        button(guest, "同じ端末で再接続").click()
        expect(guest.get_by_role("heading", name="交流会の準備")).to_be_visible()
        ask_private(guest, "期限で破棄する合成質問")

        guest.clock.install()
        open_controls(host)
        button(host, "会議を終了").click()
        button(host, "確認して実行").click()
        expect(guest.locator(".statuses").get_by_text("終了")).to_be_visible()
        expect(guest.get_by_text("終了から5分間だけ本人が保存方法を選べます", exact=False)).to_be_visible()
        guest.clock.fast_forward(301_000)
        guest.clock.run_for(3500)
        expect(guest.get_by_text("期限で破棄する合成質問", exact=True)).to_have_count(0)
        expect(guest.get_by_text("保存期限切れ", exact=True)).to_be_visible()
        button(guest, "会議").click()
        expect(button(guest, "Markdown出力")).to_be_visible()

        open_controls(host)
        button(host, "データの削除を要求").click()
        button(host, "確認して実行").click()
        expect(host.get_by_role("heading", name="会議は利用できません")).to_be_visible()
        button(guest, "接続を確認").click()
        expect(guest.get_by_role("heading", name="会議は利用できません")).to_be_visible()
        assert not errors, errors
        print("Phase 2 Chromium: host and guest, synchronization, private scope, expiration, and 5 widths passed")


if __name__ == "__main__":
    main()
