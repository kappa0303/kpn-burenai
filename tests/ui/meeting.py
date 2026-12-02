"""Run with Playwright for Python and Chromium against Vite and tests/ui/server.ts."""
import os
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

BASE_URL = "http://127.0.0.1:5173/"
HOST = "host@example.invalid"
PASSWORD = os.environ.get("KPN_UI_PASSWORD", "synthetic-password")


def button(page, name):
    if name in ("会議を開始", "会議を再開", "一時停止", "終了"):
        open_menu(page)
        open_details(page, ".meeting-operations")
    if name in ("会議", "支援", "個人", "共有"):
        close = page.get_by_role("button", name="メニューを閉じる")
        if close.is_visible():
            close.click()
    return page.get_by_role("button", name=name, exact=True)


def open_details(page, selector):
    details = page.locator(selector)
    if not details.evaluate("(node) => node.open"):
        details.locator(":scope > summary").click()


def open_menu(page):
    open_details(page, ".meeting-menu")


def open_controls(page):
    open_menu(page)
    open_details(page, ".admin-settings")
    open_details(page, ".demo-admin")
    open_details(page, ".controls")


def create_room(page, title):
    page.goto(BASE_URL)
    page.get_by_label("アカウント").fill(HOST)
    page.get_by_label("パスワード").fill(PASSWORD)
    button(page, "ログイン").click()
    page.get_by_label("会議名", exact=True).fill(title)
    page.get_by_label("事前議題", exact=False).fill("会場\n参加費")
    button(page, "会議を作成").click()
    expect(page.get_by_role("heading", name=title)).to_be_visible()
    open_controls(page)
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
        open_controls(guest)
        assert any(url.endswith("/snapshot") for url, _ in requests)
        expect(button(host, "会議を開始")).to_be_disabled()

        open_controls(host)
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
        expect(guest.locator(".meeting-current").get_by_text("AI処理停止中", exact=True)).to_be_visible()
        assert any("/timeline?view=compact" in url for url, _ in requests)
        assert any("/sync?after=" in url for url, _ in requests)

        open_controls(host)
        button(host, "一時停止").click()
        expect(guest.locator(".statuses").get_by_text("一時停止中")).to_be_visible()
        button(guest, "支援").click()
        expect(guest.get_by_text("AI利用停止中。", exact=False)).to_be_visible()
        expect(button(guest, "ここまでの整理")).to_be_disabled()
        expect(button(host, "会議を再開")).to_be_disabled()
        open_controls(host)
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
                guest.screenshot(path=str(Path(screenshot_dir) / f"phase4-{width}.png"))

        guest.set_viewport_size({"width": 390, "height": 844})
        support = button(guest, "支援")
        support.focus()
        guest.keyboard.press("Enter")
        expect(guest.get_by_role("heading", name="会議支援")).to_be_focused()
        guest.get_by_text("その他の支援（6）", exact=True).click()
        expect(guest.locator(".panel[data-panel='支援'] .feature-grid button")).to_have_count(10)
        button(guest, "ここまでの整理").click()
        expect(guest.get_by_text("根拠不足 · AI", exact=True)).to_be_visible()
        expect(guest.get_by_text("確認済みの根拠に基づく限定的な回答です。")).to_be_visible()
        assert any(url.endswith("/support") for url, _ in requests)

        private_text = "合成の本人限定質問"
        ask_private(guest, private_text)
        guest.get_by_label("本人だけの追加質問").fill("本人限定の未送信下書き")
        open_menu(guest)
        button(guest, "共有表示").click()
        expect(guest.locator(".public-board")).to_be_visible()
        expect(guest.get_by_text(private_text, exact=True)).to_have_count(0)
        expect(guest.get_by_label("本人だけの追加質問")).to_have_count(0)
        button(guest, "仮想カメラ").click()
        expect(guest.locator(".camera-board")).to_be_visible()
        button(guest, "操作画面に戻る").click()
        expect(guest.get_by_label("本人だけの追加質問")).to_have_value("本人限定の未送信下書き")
        button(guest, "共有").click()
        expect(guest.get_by_label("全員に公開する質問")).to_have_value("")
        expect(guest.locator(".panel[data-panel='共有']").get_by_text(private_text, exact=True)).to_have_count(0)
        button(guest, "個人").click()
        expect(guest.get_by_label("本人だけの追加質問")).to_have_value("本人限定の未送信下書き")
        button(guest, "この質問の共有を確認").click()
        guest.get_by_label("公開される本文").fill("選択した合成本文だけ")
        button(guest, "確認して実行").click()
        expect(guest.get_by_text("選択した合成本文だけ", exact=True)).to_be_visible()
        expect(guest.locator(".panel[data-panel='共有']").get_by_text("根拠となる発言")).to_have_count(0)

        button(host, "共有").click()
        expect(host.get_by_text("選択した合成本文だけ", exact=True)).to_be_visible()
        expect(host.get_by_text(private_text, exact=True)).to_have_count(0)

        guest_context.set_offline(True)
        expect(guest.get_by_text("接続確認中・操作停止")).to_be_visible()
        expect(button(guest, "公開前に確認する")).to_be_disabled()
        guest_context.set_offline(False)
        expect(guest.get_by_text("接続済み", exact=False).first).to_be_visible()
        assert all(private_text not in url + body and "本人限定の未送信下書き" not in url + body for url, body in requests if not url.endswith("/private"))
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
        open_controls(guest)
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

        ask_private(host, "端末へ保存する合成質問")
        guest.clock.install()
        open_controls(host)
        button(host, "終了").click()
        button(host, "確認して実行").click()
        expect(guest.locator(".statuses").get_by_text("終了")).to_be_visible()
        expect(guest.get_by_text("終了後の暫定保存期限まで、本人が保存方法を選べます", exact=False)).to_be_visible()
        guest.clock.fast_forward(301_000)
        guest.clock.run_for(3500)
        expect(guest.get_by_text("期限で破棄する合成質問", exact=True)).to_have_count(0)
        expect(guest.get_by_text("保存期限切れ", exact=True)).to_be_visible()
        button(guest, "会議").click()
        expect(button(guest, "Markdown出力")).to_be_visible()
        expect(button(guest, "議事録を編集")).to_have_count(0)
        with host.expect_download() as private_file:
            button(host, "個人チャットを端末へ保存").click()
            expect(host.get_by_text("保存内容を確認してください。")).to_be_visible()
            button(host, "TXTで保存").click()
        assert "端末へ保存する合成質問" in Path(private_file.value.path()).read_text()
        expect(host.get_by_text("端末へ保存する合成質問", exact=True)).to_have_count(0)
        button(host, "議事録を編集").click()
        host.get_by_label("議事録本文").fill("# 合成議事録\n\n主催者確認済み")
        button(host, "確認して保存").click()
        expect(host.get_by_text("人が確認済み", exact=True)).to_be_visible()
        guest.clock.run_for(16000)
        expect(guest.get_by_text("主催者確認済み", exact=False)).to_be_visible()
        for label, ext in (("テキスト出力", "txt"), ("Markdown出力", "md")):
            with guest.expect_download() as event:
                button(guest, label).click()
            downloaded = event.value
            assert downloaded.suggested_filename.endswith("." + ext)
            assert "主催者確認済み" in Path(downloaded.path()).read_text()

        open_controls(host)
        button(host, "データの削除を要求").click()
        button(host, "確認して実行").click()
        expect(host.get_by_role("heading", name="会議は利用できません")).to_be_visible()
        button(guest, "接続を確認").click()
        expect(guest.get_by_role("heading", name="会議は利用できません")).to_be_visible()
        manual = browser.new_context(viewport={"width": 1280, "height": 960}).new_page()
        manual.on("pageerror", lambda error: errors.append(type(error).__name__))
        create_room(manual, "手動議事録の合成会議")
        button(manual, "担当者を指定").click()
        button(manual, "本人として同意する").click()
        manual.get_by_label("字幕取得担当者として、全員に説明し同意を確認しました").check()
        button(manual, "担当者の確認を登録").click()
        button(manual, "会議を開始").click()
        expect(manual.locator(".statuses").get_by_text("会議中")).to_be_visible()
        open_controls(manual)
        button(manual, "同意を撤回する").click()
        expect(manual.get_by_text("本人の同意　同意が必要")).to_be_visible()
        button(manual, "終了").click()
        button(manual, "確認して実行").click()
        expect(manual.get_by_text("議事録AIの生成を拒否しました。", exact=False)).to_be_visible()
        expect(button(manual, "Markdown出力")).to_be_disabled()
        button(manual, "議事録を手動作成").click()
        manual.get_by_label("議事録本文").fill("# 手動作成の合成議事録")
        button(manual, "確認して保存").click()
        expect(manual.get_by_text("手動で作成した議事録", exact=True)).to_be_visible()
        expect(button(manual, "テキスト出力")).to_be_enabled()
        expect(button(manual, "Markdown出力")).to_be_enabled()
        operator = browser.new_context(viewport={"width": 390, "height": 844}).new_page()
        operator.on("pageerror", lambda error: errors.append(type(error).__name__))
        operator.goto(BASE_URL)
        operator.get_by_label("アカウント").fill("operator@example.invalid")
        operator.get_by_label("パスワード").fill(PASSWORD)
        with operator.expect_response(lambda response: response.url.endswith("/api/auth/login")) as login:
            button(operator, "ログイン").click()
        csrf = login.value.json()["csrf"]
        for label in ("インフラ費用見積", "月跨ぎ債務（予約・未確定の内数）", "削除・安全停止の原資",
                      "通常AIの利用可能残額", "機能別の確定費用（合成・移管）"):
            expect(operator.get_by_text(label, exact=True)).to_be_visible()
        assert operator.request.post(BASE_URL + "api/admin/budget/reserve",
            headers={"Origin": BASE_URL.rstrip("/"), "X-CSRF-Token": csrf},
            data={"id": "ui-budget", "purpose": "support", "rateVersion": "synthetic", "maximum": 390000000}).ok
        operator.get_by_label("対象予約ID").fill("ui-budget")
        button(operator, "予約を確認").click()
        expect(operator.get_by_text("登録済みの合成証跡ID", exact=True)).to_be_visible()
        expect(operator.get_by_text("通常AI 停止中 ／ 議事録AI 受付可能")).to_be_visible(timeout=15000)
        expect(operator.get_by_text("端末へ保存する合成質問", exact=True)).to_have_count(0)
        assert not errors, errors
        print("Phase 4 Chromium: host and guest, synchronization, private scope, expiration, 5 widths, manual minutes after refusal, and operator budget passed")


if __name__ == "__main__":
    main()
