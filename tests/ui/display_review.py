"""Chromium UI review against build:demo. Set KPN_UI_SCREENSHOTS to save images."""
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

BASE = os.environ.get("KPN_DEMO_URL", "http://127.0.0.1:4177/")
OUTPUT = os.environ.get("KPN_UI_SCREENSHOTS")
RATIOS = {"16-9": 16 / 9, "4-3": 4 / 3, "1-1": 1}
DENSITIES = ("simple", "standard", "dense")


def capture(page, name, selector=None):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), name
    if OUTPUT:
        path = Path(OUTPUT) / (name + ".png")
        path.parent.mkdir(parents=True, exist_ok=True)
        (page.locator(selector) if selector else page).screenshot(path=path)


def camera_bounds(page, aspect):
    canvas = page.locator(".camera-board")
    bounds = canvas.bounding_box()
    assert abs(bounds["width"] / bounds["height"] - RATIOS[aspect]) < .02
    heights = canvas.evaluate("(node) => [node.clientHeight, node.scrollHeight]")
    assert heights[1] <= heights[0] + 1, (page.url, heights)
    expect(canvas.locator(":is(button, select, a)")).to_have_count(0)
    assert page.evaluate("document.documentElement.scrollHeight <= innerHeight + 1")


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=os.environ.get("KPN_CHROMIUM", "/usr/bin/chromium"), args=["--no-sandbox"]
        )
        page = browser.new_page(viewport={"width": 390, "height": 844}, locale="ja-JP")
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(BASE)
        blocked = page.evaluate('''() => new Promise(resolve => {
          const timer = setTimeout(() => resolve('timeout'), 2000);
          document.addEventListener('securitypolicyviolation', event => {
            clearTimeout(timer);
            resolve(event.effectiveDirective);
          }, { once: true });
          fetch('http://127.0.0.1:9/').catch(() => {});
        })''')
        assert blocked == "connect-src", blocked
        menu = page.locator(".meeting-menu > summary")
        menu.click()
        page.locator(".demo-operations > summary").click()
        page.locator(".demo-progress > summary").click()
        page.get_by_role("button", name="自動進行を停止").click()
        page.get_by_role("button", name="進行中の合成会議を体験").click()
        page.locator(".demo-operations > summary").click()
        assert 280 <= page.locator(".demo-header-actions").bounding_box()["width"] <= 320
        capture(page, "menu")
        page.locator(".menu-backdrop").click(position={"x": 5, "y": 500})
        expect(page.locator(".demo-header-actions")).to_be_hidden()
        menu.click()
        page.get_by_role("button", name="仮想カメラ表示", exact=True).click()
        page.get_by_label("カメラの比率").select_option("4-3")
        page.get_by_label("カメラ表示密度").select_option("dense")
        camera_bounds(page, "4-3")
        capture(page, "camera-controls")
        page.get_by_role("button", name="操作画面に戻る").click()
        nav = page.locator(".mobile-nav")
        nav.get_by_role("button", name="支援").click()
        page.get_by_role("button", name="ここまでの整理").click()
        expect(page.locator(".support-response .answer")).to_contain_text("回答済み")
        capture(page, "support")
        nav.get_by_role("button", name="個人").click()
        page.get_by_role("button", name="個人の質問を送る").click()
        expect(page.locator('.chat-panel[data-panel="個人"] article .answer')).to_contain_text("回答済み")
        capture(page, "private")
        nav.get_by_role("button", name="共有").click()
        page.get_by_role("button", name="公開前に確認する").click()
        page.get_by_role("button", name="確認して実行").click()
        expect(page.locator('.chat-panel[data-panel="共有"] article .answer')).to_contain_text("回答済み")
        capture(page, "shared-chat")
        menu.click()
        page.get_by_role("button", name="共有表示", exact=True).click()
        for width, height in ((390, 844), (844, 390), (1280, 720), (1920, 1080)):
            page.set_viewport_size({"width": width, "height": height})
            expect(page.locator(".shared-board .board-issues li")).to_have_count(2)
            capture(page, f"shared-{width}")
        page.get_by_role("button", name="全画面切替").click()
        assert page.evaluate("Boolean(document.fullscreenElement)")
        page.evaluate("document.exitFullscreen()")
        page.get_by_role("button", name="仮想カメラ", exact=True).or_(
            page.get_by_role("button", name="カメラ表示", exact=True)).click()
        expect(page.get_by_label("カメラの比率")).to_have_value("4-3")
        expect(page.get_by_label("カメラ表示密度")).to_have_value("dense")

        for aspect in RATIOS:
            for density in DENSITIES:
                page.set_viewport_size({"width": 360, "height": 420})
                page.goto(f"{BASE}?view=camera&aspect={aspect}&density={density}&clean=1")
                expect(page.locator(".camera-board h1")).to_have_text("会場の選定")
                camera_bounds(page, aspect)
                capture(page, f"camera-{aspect}-{density}", ".camera-board")
                page.locator(".board-topic p").evaluate(
                    "(node) => { node.textContent = '各候補の利用条件を整理し、次回の参加者募集に向けた会場の空き状況と見積もりの確認が必要です。'.repeat(5); }"
                )
                page.locator(".board-grid li").evaluate_all(
                    "(nodes) => nodes.forEach(node => { node.textContent += 'と当日の案内体制について、担当者に改めて確認を依頼する'; })"
                )
                camera_bounds(page, aspect)

        page.goto(f"{BASE}?view=camera&aspect=invalid&density=invalid")
        expect(page.get_by_label("カメラの比率")).to_have_value("16-9")
        expect(page.get_by_label("カメラ表示密度")).to_have_value("standard")
        page.get_by_label("カメラの比率").select_option("1-1")
        camera_bounds(page, "1-1")
        assert errors == [], errors
        browser.close()
    print("Chromium display, chat and menu checks passed")


if __name__ == "__main__":
    main()
