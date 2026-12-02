"""Chromium MV3 acceptance and optional real-time synthetic endurance."""
from argparse import ArgumentParser
from collections import Counter
import json
import math
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import monotonic, time
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright
from meeting import BASE_URL, PASSWORD, ask_private, button, create_room, open_controls


def confirm_versioned(page, label, operation):
    for _ in range(3):
        with page.expect_response(
            lambda response: response.url.endswith("/" + operation) and response.request.method == "POST"
        ) as received:
            button(page, label).click()
        if received.value.ok:
            return
        # Each participant has a separately polled view of the room version.
        assert received.value.status == 409
        expect(button(page, label)).to_be_enabled(timeout=15_000)
    raise AssertionError("could not confirm the current room version")


def consent(page):
    open_controls(page)
    confirm_versioned(page, "本人として同意する", "consent")
    expect(page.get_by_text("本人の同意　同意済み")).to_be_visible(timeout=15_000)


def explain(page):
    open_controls(page)
    checkbox = page.get_by_label("字幕取得担当者として、全員に説明し同意を確認しました")
    for _ in range(3):
        checkbox.check()
        with page.expect_response(lambda response: response.url.endswith("/explain")) as received:
            button(page, "担当者の確認を登録").click()
        if received.value.ok:
            break
        assert received.value.status == 409
    expect(page.get_by_text("担当者による説明確認　確認済み")).to_be_visible(timeout=15_000)


def pair(ext, host, room, generation, consent, participants, endurance=False):
    button(ext, "公開鍵を生成").click()
    key = ext.get_by_label("主催者に渡す公開鍵")
    expect(key).not_to_have_value("")
    open_controls(host)
    host.get_by_label("指定担当者の公開鍵").fill(key.input_value())
    button(host, "ペアコードを発行").click()
    code = host.get_by_label("指定担当者に渡すペアコード")
    expect(code).not_to_have_value("")
    ext.get_by_label("会議 ID", exact=True).fill(room)
    ext.get_by_label("取得世代", exact=True).fill(str(generation))
    ext.get_by_label("同意版", exact=True).fill(str(consent))
    ext.get_by_label("ペアコード", exact=True).fill(code.input_value())
    button(ext, "ペアリング").click()
    expect(ext.locator("#status")).to_contain_text("接続済み")
    ext.get_by_label("Web の会議・同意版と固定接続先を確認した").check()
    ext.locator("#participants").select_option(str(participants))
    ext.locator("#endurance").set_checked(endurance)
    button(ext, "合成字幕を開始").click()
    expect(ext.locator("#status")).to_contain_text("同意版確認済み")


def diagnostics(ext):
    return ext.evaluate("chrome.runtime.sendMessage({command: 'status'})")


def wait_for_diagnostic(ext, key, minimum, timeout):
    deadline = monotonic() + timeout
    while monotonic() < deadline:
        sample = diagnostics(ext)
        if sample[key] >= minimum:
            return
        assert sample["phase"] == "capturing", sample["reason"]
        ext.wait_for_timeout(500)
    raise AssertionError(f"{key} did not reach {minimum}")


def watch_render(page):
    page.evaluate("""() => {
        const seen = new WeakMap();
        const samples = window.captionRenderMs = [];
        const timeline = document.querySelector('#timeline');
        new MutationObserver(() => {
            const now = Date.now();
            for (const time of timeline.querySelectorAll('details ol time[datetime]')) {
                if (seen.get(time) === time.dateTime) continue;
                seen.set(time, time.dateTime);
                const lag = now - Date.parse(time.dateTime);
                if (lag >= 0 && samples.length < 8000) samples.push(lag);
            }
        }).observe(timeline, { subtree: true, childList: true, attributes: true, attributeFilter: ['datetime'] });
    }""")


def render_metrics(pages):
    return [{"device": index, "visibility": page.evaluate("document.visibilityState"),
             "samples": len(values), "captionRenderMs": stats(values)}
            for index, page in enumerate(pages, 1)
            if (values := page.evaluate("window.captionRenderMs")) is not None]


def run_support(page, labels):
    page.bring_to_front()
    button(page, "支援").click()
    panel = page.locator(".panel[data-panel='支援']")
    others = panel.locator(":scope > details")
    if not others.evaluate("node => node.open"):
        others.locator("summary").click()
    for label in labels:
        with page.expect_response(lambda response: response.url.endswith("/support")) as received:
            button(panel, label).click()
        assert received.value.ok, (label, received.value.status)


def stats(values):
    values = sorted(values)
    if not values:
        return None
    return {name: round(values[math.ceil(len(values) * fraction) - 1], 2)
            for name, fraction in (("p50", .5), ("p95", .95), ("max", 1))}


def http_metrics(after_ms=0):
    path = os.environ.get("KPN_UI_TELEMETRY")
    if not path:
        return {}
    rows = [json.loads(line) for line in Path(path).read_text().splitlines()]
    rows = [row for row in rows if row["at"] >= after_ms]
    return {
        "operations": dict(Counter(f'{r["method"]} {r["action"]} {r["status"]}' for r in rows)),
        "serverBatchMs": stats(r["ms"] for r in rows if r["action"] == "batch" and r["method"] == "POST" and r["status"] == 200),
        "syncResponseBytes": stats(r["bytes"] for r in rows if r["action"] in {"sync", "snapshot"} and r["status"] == 200),
        "deleteRequestMs": stats(r["ms"] for r in rows if r["action"] == "delete-worker" and r["status"] == 200),
        "droppedCommittedAck": sum(row["dropped"] for row in rows),
        "repeatedTransportNonce": sum(row["repeatedTransportNonce"] for row in rows),
    }


def process_sample():
    """Sample aggregate browser/driver and API memory and cumulative CPU on Linux."""
    if sys.platform != "linux":
        return {}
    output = subprocess.check_output(["ps", "-o", "pid=,ppid=,rss=,cputimes=", "-e"], text=True)
    rows = [[int(item) for item in line.split()] for line in output.splitlines()]
    family = {os.getpid()}
    while True:
        members = {pid for pid, parent, _, _ in rows if parent in family}
        if members <= family:
            break
        family |= members
    api_pid = int(os.environ.get("KPN_UI_API_PID", "0"))
    return {name: {"rssKiB": sum(row[2] for row in subset), "cpuSeconds": sum(row[3] for row in subset)}
            for name, subset in (("browserAndDriver", [r for r in rows if r[0] in family]),
                                 ("api", [r for r in rows if r[0] == api_pid]))}


def report(ext, started, participants, label, **extra):
    result = diagnostics(ext)
    buckets = result.pop("ackLatencyBuckets250ms", {})
    for name, counts in buckets.items():
        result[f"{name}AckMsBucketUpper"] = stats(i * 250 for i, count in enumerate(counts) for _ in range(count))
    print(json.dumps({"backend": os.environ.get("KPN_UI_STORE", "memory"), "participants": participants,
                      "stage": label, "elapsedSeconds": round(monotonic() - started, 2),
                      "worker": result, "process": process_sample(), **extra}, ensure_ascii=False), flush=True)
    return result


def main():
    parser = ArgumentParser()
    parser.add_argument("--participants", type=int, choices=(3, 4), default=3)
    parser.add_argument("--endurance", action="store_true")
    args = parser.parse_args()
    participants = args.participants
    expected = 102 if participants == 3 else 104
    path = Path(__file__).resolve().parents[2] / "prototypes/w01-p/extension"
    with sync_playwright() as pw, TemporaryDirectory() as profile:
        context = pw.chromium.launch_persistent_context(
            profile, executable_path=os.environ.get("KPN_CHROMIUM", pw.chromium.executable_path),
            ignore_default_args=["--disable-extensions"],
            args=["--no-sandbox", f"--disable-extensions-except={path}", f"--load-extension={path}"],
        )
        browser = pw.chromium.launch(executable_path=os.environ.get("KPN_CHROMIUM", pw.chromium.executable_path),
                                     args=["--no-sandbox"])
        try:
            worker = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker", timeout=15_000)
            ext = context.new_page()
            ext.goto(worker.url.rsplit("/", 1)[0] + "/synthetic.html")
            expect(ext.locator("#version")).to_have_text("v0.5.1")
            assert worker.evaluate("""async () => {
                try {
                    const response = await fetch('http://127.0.0.1:8787/api/health', {
                        credentials: 'omit', redirect: 'error', cache: 'no-store'
                    });
                    return response.ok && (await response.json()).extension === 'synthetic-p5a';
                } catch {
                    return false;
                }
            }"""), "The service worker could not read the synthetic loopback health endpoint"
            host = context.new_page()
            link, code = create_room(host, "Phase 5A 合成接続")
            room = parse_qs(urlparse(link).query)["room"][0]
            guests = [browser.new_page() for _ in range(participants - 1)]
            for index, guest in enumerate(guests, 1):
                guest.goto(link)
                guest.get_by_label("参加コード").fill(code)
                guest.get_by_label("表示名").fill(f"合成参加者 {index}")
                guest.get_by_label("説明を確認し、参加に同意します").check()
                button(guest, "参加を申請").click()
                expect(guest.get_by_role("heading", name="主催者の承認待ち")).to_be_visible()
                button(host, "承認").click()
                expect(guest.get_by_role("heading", name="Phase 5A 合成接続")).to_be_visible()

            host.get_by_label("担当者を選ぶ").select_option(label="合成参加者 1")
            button(host, "担当者を指定").click()
            expect(host.get_by_text("現在の担当者　合成参加者 1")).to_be_visible()
            for page in [host, *guests]:
                consent(page)
            explain(guests[0])
            button(host, "会議を開始").click()
            expect(host.locator(".statuses").get_by_text("会議中")).to_be_visible()
            for page in [host, *guests]:
                watch_render(page)
            state_path = BASE_URL + f"api/rooms/{room}/status"
            first = context.request.get(state_path).json()
            pair(ext, host, room, first["generation"], first["consentVersion"], participants, args.endurance)
            started = monotonic()
            wait_for_diagnostic(ext, "acks", expected, 75)
            if not args.endurance:
                host.bring_to_front()
                open_controls(host)
                assert context.request.get(state_path).json()["captureStatus"]["lastReceiptSeq"] == expected
                expect(host.get_by_text(f"サーバー保存済みの最大連番 {expected}", exact=False)).to_be_visible(timeout=22_000)
            if os.environ.get("KPN_UI_TELEMETRY"):
                assert diagnostics(ext)["retries"] == 1
            guest = guests[1]
            open_controls(guest)
            expect(guest.get_by_role("heading", name="字幕取得の接続")).to_have_count(0)
            expect(guest.get_by_label("指定担当者に渡すペアコード")).to_have_count(0)
            open_controls(guests[0])
            expect(guests[0].get_by_role("heading", name="字幕取得の接続")).to_be_visible()
            guest.bring_to_front()
            guest.locator(".meeting-menu > summary").click()
            guest.locator(".timeline-captions > summary").click()
            expect(guest.get_by_text("訂正します。合成会議の会場は第二会議室です。")).to_be_visible(timeout=22_000)
            button(guest, "支援").click()
            support = guest.locator(".panel[data-panel='支援']")
            button(support, "ここまでの整理").click()
            expect(support.get_by_text("AI", exact=False).first).to_be_visible()

            expect(guest.locator("#timeline article").first).to_be_visible(timeout=95_000)
            wait_for_diagnostic(ext, "rotations", 1, 45)
            report(ext, started, participants, "short-fixture", http=http_metrics(), render=render_metrics([host, *guests]))
            guest.locator(".agenda-panel > summary").click()
            expect(guest.locator("#agenda summary").filter(has_text=re.compile(r"^会場\s*·"))).to_be_visible()
            run_support(guest, ["抜け漏れ確認", "未解決事項", "別の視点", "アイデア・提案"])
            run_support(guests[0], ["次に話すこと", "矛盾確認", "決定事項の確認", "宿題・タスクの確認", "会議終了前チェック"])

            private_text = "本人限定の合成カナリア"
            ask_private(guest, private_text)
            button(guest, "この質問の共有を確認").click()
            guest.get_by_label("公開される本文").fill("編集した共有用の合成本文")
            button(guest, "確認して実行").click()
            button(host, "共有").click()
            expect(host.get_by_text("編集した共有用の合成本文", exact=True)).to_be_visible(timeout=25_000)
            expect(host.get_by_text(private_text, exact=True)).to_have_count(0)
            button(guest, "共有").click()
            guest.get_by_label("全員に公開する質問").fill("合成の会場を確認できますか？")
            button(guest, "公開前に確認する").click()
            button(guest, "確認して実行").click()
            expect(host.get_by_text("合成の会場を確認できますか？", exact=True)).to_be_visible(timeout=25_000)

            guest.context.set_offline(True)
            expect(guest.get_by_text("接続確認中・操作停止")).to_be_visible()
            guest.context.set_offline(False)
            expect(guest.get_by_text("接続済み", exact=False).first).to_be_visible()

            if args.endurance:
                # Wait on elapsed wall-clock time while Playwright and browser events keep flowing.
                previous = diagnostics(ext)
                for minutes in (30, 60, 90, 120):
                    deadline = started + minutes * 60
                    while monotonic() < deadline:
                        ext.wait_for_timeout(max(1, min(5000, (deadline - monotonic()) * 1000)))
                        assert diagnostics(ext)["phase"] == "capturing"
                    sample = report(ext, started, participants, f"{minutes}min", http=http_metrics(),
                                    render=render_metrics([host, *guests]))
                    for counter in ("rotations", "leaseRenewals", "acks"):
                        assert sample[counter] > previous[counter], counter
                    previous = sample
                expected += 476 * participants * 3 - participants + 2
                expect(ext.locator("#metrics")).to_contain_text(f"永続ACK {expected}", timeout=15_000)
                assert diagnostics(ext)["observed"] == expected
                expect(guest.get_by_text(f"合成耐久 7185-{participants}", exact=False).first).to_be_visible(timeout=25_000)
                report(ext, started, participants, "endurance-complete", http=http_metrics())
            else:
                expect(ext.locator("#status")).to_contain_text("合成シナリオ完了")

            open_controls(guest)
            confirm_versioned(guest, "同意を撤回する", "consent")
            expect(ext.locator("#status")).to_contain_text("停止中", timeout=18_000)
            open_controls(guest)
            expect(guest.get_by_text("本人の同意　同意が必要")).to_be_visible()
            for page in [host, *guests]:
                consent(page)
            explain(guests[0])
            button(host, "会議を再開").click()
            expect(host.locator(".statuses").get_by_text("会議中")).to_be_visible()
            second = context.request.get(state_path).json()
            assert second["generation"] > first["generation"]
            pair(ext, host, room, second["generation"], second["consentVersion"], participants)
            expect(ext.locator("#metrics")).to_contain_text(re.compile(r"永続ACK [1-9]"), timeout=18_000)
            open_controls(host)
            button(host, "終了").click()
            button(host, "確認して実行").click()
            expect(host.get_by_text("下書き・確認待ち", exact=True)).to_be_visible(timeout=20_000)
            expect(ext.locator("#status")).to_contain_text("停止中", timeout=18_000)
            button(host, "議事録を編集").click()
            host.get_by_label("議事録本文").fill("# 合成議事録\n\n主催者確認済み")
            button(host, "確認して保存").click()
            expect(host.get_by_text("人が確認済み", exact=True)).to_be_visible()
            with host.expect_download() as downloaded:
                button(host, "Markdown出力").click()
            assert "主催者確認済み" in Path(downloaded.value.path()).read_text()
            button(guest, "個人").click()
            expect(guest.get_by_text(private_text, exact=True)).to_be_visible()
            button(guest, "保存せず破棄").click()
            expect(guest.get_by_text(private_text, exact=True)).to_have_count(0)

            open_controls(host)
            deletion_start = time() * 1000
            api_pid = os.environ.get("KPN_UI_API_PID")
            if api_pid and not args.endurance:
                # Jump the isolated test server clock only after finishing
                # the minutes and private-history steps.
                os.kill(int(api_pid), signal.SIGUSR2)
                host.bring_to_front()
            else:
                button(host, "データの削除を要求").click()
                button(host, "確認して実行").click()
            expect(host.get_by_role("heading", name="会議は利用できません")).to_be_visible(timeout=25_000)
            operator = browser.new_context()
            login = operator.request.post(BASE_URL + "api/auth/login", headers={"Origin": BASE_URL.rstrip("/")},
                                          data={"email": "operator@example.invalid", "password": PASSWORD})
            assert login.ok
            for _ in range(30):
                result = operator.request.post(BASE_URL + f"api/admin/deletion/{room}",
                    headers={"Origin": BASE_URL.rstrip("/"), "X-CSRF-Token": login.json()["csrf"]}, data={})
                if result.status != 429:
                    break
                ext.wait_for_timeout(1000)
            assert result.ok and result.json()["deleted"]
            report(ext, started, participants, "deleted", http=http_metrics(), deletionHttp=http_metrics(deletion_start))
            print("Chromium MV3 synthetic capture, ACK, participant sync, stop, re-pair, minutes and deletion passed")
        except Exception:
            print(json.dumps({"stage": "failed", "http": http_metrics()}), flush=True)
            raise
        finally:
            browser.close()
            context.close()


if __name__ == "__main__":
    main()
