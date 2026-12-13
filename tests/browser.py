"""Exercise the actual standalone download in Chromium."""
import io
import zipfile
import sys
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect


def archive():
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w", compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr("store-main/README.md", "[See docs](guide.md)\n")
        z.writestr("store-main/settings.json", '{"version": 1}')
        z.writestr("store-main/icons/a.png", b"sample" * 800)
        z.writestr("store-main/icons/b.png", b"sample" * 800)
    return dict(name="store.zip", mimeType="application/zip", buffer=data.getvalue())


def check(page, width):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(Path("dist/RepoTune.html").resolve().as_uri())
    expect(page.locator("article")).to_have_count(6)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.screenshot(path=f"preview-{width}.png")
    page.click("[data-filter=error]")
    expect(page.locator("article")).to_have_count(1)
    page.click("[data-filter=all]")
    page.fill("#query", "missing-link")
    expect(page.locator("article")).to_have_count(1)
    for selector, text in [("#save", "Suggested fix"), ("#patch", 'src="logo.png"')]:
        with page.expect_download() as downloaded:
            page.click(selector)
        assert text in downloaded.value.path().read_text()
    page.set_input_files("#archive", archive())
    expect(page.locator("#name")).to_have_text("store.zip")
    expect(page.locator("article")).to_have_count(2)
    expect(page.locator("#cards")).to_contain_text("guide.md")
    expect(page.locator("#gaps")).to_be_hidden()
    with tempfile.TemporaryDirectory() as folder:
        Path(folder, "bad.json").write_text('{"bad":}')
        page.set_input_files("#directory", str(Path(folder).resolve()))
        expect(page.locator("#kind")).to_have_text("LOCAL FOLDER")
        expect(page.locator("#cards")).to_contain_text("Invalid strict JSON")
    page.fill("#url", "bad input")
    page.click("#scan button")
    expect(page.locator("#status")).to_contain_text("Scan stopped")
    page.click("#demo")
    expect(page.locator("article")).to_have_count(6)
    assert not errors, errors


with sync_playwright() as p:
    browser = p.chromium.launch()
    if "--live" in sys.argv:
        page = browser.new_page()
        page.goto(Path("dist/RepoTune.html").resolve().as_uri())
        page.fill("#url", "ricardopopper21-cmd/dokidial")
        page.click("#scan button")
        page.wait_for_function("document.querySelector('#kind').textContent.includes('PUBLIC GITHUB') || document.querySelector('#status').textContent.includes('stopped')", timeout=60000)
        print(page.locator("#status").text_content(), page.locator("#kind").text_content(), page.locator("#stats").inner_text())
        expect(page.locator("#cards")).to_contain_text("assets/hosts.webp")
        expect(page.locator("#gaps")).to_be_hidden()
    else:
        for width in [1200, 390]:
            page = browser.new_page(viewport={"width": width, "height": 980})
            check(page, width)
            page.close()
    browser.close()
