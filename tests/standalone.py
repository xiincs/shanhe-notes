"""Run on an isolated workstation with Go, Node, MySQL, Nginx, OpenSSL and Playwright.

All processes bind to loopback. All writes go to a temporary database and build tree.
The prebuilt web UI must be present in dist. No existing Notes server is contacted.
"""

import base64
import hashlib
import os
import secrets
import socket
import subprocess
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
HOST = "127.0.0.1"
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def port():
    with socket.socket() as sock:
        sock.bind((HOST, 0))
        return sock.getsockname()[1]


@contextmanager
def running(cmd, cwd, listen, env=None):
    with subprocess.Popen(cmd, cwd=cwd, env=env) as proc:
        try:
            for _ in range(300):
                if proc.poll() is not None:
                    raise RuntimeError(f"{cmd[0]} exited early")
                try:
                    socket.create_connection((HOST, listen), timeout=0.3).close()
                    break
                except OSError:
                    time.sleep(0.1)
            else:
                raise TimeoutError(cmd[0])
            yield
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    proc.kill()


@contextmanager
def database(work):
    sql = port()
    cred = secrets.token_hex(24)
    init = work / "init.sql"
    init.write_text(
        f"ALTER USER 'root'@'localhost' IDENTIFIED BY '{secrets.token_hex(24)}';\n"
        "CREATE DATABASE notes CHARACTER SET utf8mb4;\n"
        f"CREATE USER 'notes'@'127.0.0.1' IDENTIFIED BY '{cred}';\n"
        "GRANT SELECT, UPDATE, DELETE, INSERT, CREATE, ALTER, INDEX ON notes.* TO 'notes'@'127.0.0.1';\n",
        encoding="utf8",
    )
    cmd = [
        "mysqld",
        "--no-defaults",
        "--datadir=" + (work / "mysql").as_posix(),
        "--bind-address=" + HOST,
        "--port=" + str(sql),
        "--secure-file-priv=NULL",
        "--loose-mysqlx=OFF",
        "--socket=" + (work / "db.sock").as_posix(),
    ]
    subprocess.run([*cmd, "--initialize-insecure"], cwd=work, check=True)
    with running([*cmd, "--init-file=" + init.as_posix()], work, sql):
        yield f"notes:{cred}@tcp({HOST}:{sql})/notes?charset=utf8mb4"


@contextmanager
def proxy(work, backend):
    web = port()
    (work / "logs").mkdir()
    (work / "temp").mkdir()
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-keyout",
            "key",
            "-out",
            "cert",
            "-subj",
            "/CN=localhost",
            "-days",
            "1",
        ],
        cwd=work,
        check=True,
        stderr=subprocess.DEVNULL,
    )
    conf = (ROOT / "deploy/nginx.conf").read_text("utf8")
    conf = conf.replace("listen 80;", f"listen {HOST}:{port()};").replace(
        "listen 443 ssl;", f"listen {HOST}:{web} ssl;"
    )
    conf = conf.replace(
        "/etc/letsencrypt/live/notes.example.org/fullchain.pem", "cert"
    ).replace("/etc/letsencrypt/live/notes.example.org/privkey.pem", "key")
    conf = conf.replace("notes.example.org", HOST).replace(
        "127.0.0.1:4191", f"{HOST}:{backend}"
    )
    (work / "nginx.conf").write_text(
        "daemon off;\nmaster_process off;\nevents {}\nhttp {\n" + conf + "\n}",
        encoding="utf8",
    )
    cmd = ["nginx", "-p", work.as_posix() + "/", "-c", "nginx.conf"]
    subprocess.run([*cmd, "-t"], cwd=work, check=True)
    with running(cmd, work, web):
        yield f"https://{HOST}:{web}"


def login(browser, base, password, width):
    page = browser.new_page(
        ignore_https_errors=True,
        has_touch=width < 500,
        is_mobile=width < 500,
        viewport=dict(width=width, height=850),
    )
    page.set_default_timeout(12000)
    page.goto(base + "/connect")
    page.locator('a[href="/admin"]').click()
    page.locator(".gate input").fill(password)
    page.locator(".gate button").click()
    expect(page.locator(".gate")).to_have_count(0)
    if not page.locator("[data-opener=account]").is_visible():
        page.get_by_label("切换笔记库", exact=True).first.click()
    page.locator("[data-opener=account]").first.click()
    expect(page.locator(".pro-number")).to_have_text("No.002")
    expect(page.locator(".pro-membership")).to_be_visible()
    if width < 500:
        expect(page.locator(".account[role=dialog]")).to_be_visible()
    page.keyboard.press("Escape")
    return page


def exercise(browser, base, password, assets):
    api = base + "/api/v1/"
    origin = {"Origin": base}
    desktop = login(browser, base, password, 1400)
    phone = login(browser, base, password, 390)
    desktop.wait_for_function(
        "navigator.serviceWorker.controller !== null", timeout=30000
    )
    desktop.reload()
    desktop.locator(".file-name").fill("integration")
    with desktop.expect_response(
        lambda r: r.request.method == "POST" and r.url == api + "admin/notes"
    ) as saved:
        desktop.locator(".cm-content").click()
        desktop.keyboard.insert_text("private body")
    assert saved.value.status == 201
    note = saved.value.json()
    assert note["visibility"] == "private"
    phone.goto(base + "/notes/" + str(note["id"]))
    expect(phone.locator(".cm-content")).to_contain_text("private body")
    phone.context.set_offline(True)
    phone.goto(base + "/")
    expect(phone).to_have_url(base + "/local")
    expect(phone.locator(".cm-content")).not_to_contain_text("private body")
    phone.context.set_offline(False)
    print(
        "PASS desktop autosave, mobile read, service worker and offline local library"
    )

    path = api + "notes/" + str(note["id"])
    anon = browser.new_context(ignore_https_errors=True).request
    assert anon.get(path).status == 404
    media = desktop.request.post(
        api + "admin/media",
        headers=origin,
        multipart={
            "file": {"name": "pixel.png", "mimeType": "image/png", "buffer": PNG}
        },
    )
    assert media.status == 201
    url = base + media.json()["url"]
    assert desktop.request.get(url).body() == PNG and anon.get(url).status == 404
    assert "no-store" in anon.get(url).headers["cache-control"]
    assert not anon.get(api + "notes").json()["notes"]
    print("PASS private details, media and visitor list")

    for host in ["shanhe.local", "appassets.androidplatform.net"]:
        desktop.goto(base + "/connect")
        desktop.locator("#grant").click()
        expect(desktop.locator("#code")).to_be_visible()
        code = desktop.locator("#code").input_value()
        dev = browser.new_page(ignore_https_errors=True, service_workers="block")
        shell = "https://" + host
        dev.context.grant_permissions(["local-network-access"], origin=shell)

        def asset(route):
            file = (assets / urlsplit(route.request.url).path.lstrip("/")).resolve()
            route.fulfill(
                path=file
                if file.is_relative_to(assets) and file.is_file()
                else assets / "index.html"
            )

        dev.route(shell + "/**", asset)
        dev.set_default_timeout(12000)
        dev.goto(shell + "/index.html")
        dev.locator("[data-opener=account]").first.click()
        dev.locator(".device-login input").fill(code)
        dev.locator(".device-login form button").click()
        editor = dev.locator(".cm-content")
        expect(editor).to_contain_text("private body")
        dev.locator("[data-opener=account]").first.click()
        expect(dev.locator(".pro-number")).to_have_text("No.002")
        dev.keyboard.press("Escape")
        dev.context.set_offline(True)
        dev.reload()
        expect(editor).to_contain_text("private body")
        dev.locator("[data-opener=account]").first.click()
        expect(dev.locator(".pro-number")).to_have_text("No.002")
        dev.keyboard.press("Escape")
        if host == "shanhe.local":
            dev.close()
            continue
        editor.click()
        dev.keyboard.press("Control+End")
        dev.keyboard.insert_text(" offline-edit")
        dev.keyboard.press("Control+s")
        expect(dev.get_by_text("离线 · 已存本机", exact=True).first).to_be_visible()
        updated = desktop.request.put(
            api + "admin/notes/" + str(note["id"]),
            headers={**origin, "If-Match": note["updatedAt"]},
            data=dict(
                title="integration",
                visibility="private",
                body="web edit ![pixel](" + media.json()["url"] + ")",
            ),
        )
        assert updated.ok and anon.get(url).status == 404
        with dev.expect_response(
            lambda r: r.url == api + "device/admin/notes" and r.status == 201
        ) as pushed:
            dev.context.set_offline(False)
        copy = pushed.value.json()
        assert (
            "冲突副本" in copy["title"]
            and copy["visibility"] == "private"
            and "offline-edit" in copy["body"]
        )
        assert "web edit" in desktop.request.get(path).json()["body"]
    print(
        "PASS both device origins, offline card cache, reconnect and private conflict copy"
    )
    public = desktop.request.post(
        api + "admin/notes",
        headers=origin,
        data=dict(title="public-example", body="public", visibility="public"),
    )
    assert public.status == 201
    feed = anon.get(base + "/feed.xml").text()
    assert "public-example" in feed and "integration" not in feed
    assert [n["title"] for n in anon.get(api + "notes").json()["notes"]] == [
        "public-example"
    ]
    for _ in range(5):
        assert (
            anon.post(
                api + "auth/password", headers=origin, data=dict(password="wrong")
            ).status
            == 401
        )
    limited = anon.post(
        api + "auth/password", headers=origin, data=dict(password="wrong")
    )
    assert limited.status == 429 and int(limited.headers["retry-after"]) > 0
    print("PASS public feed and login rate limiting")


def main(work):
    backend = port()
    exe = work / "notes.exe"
    assets = work / "device"
    password = secrets.token_hex(24)
    subprocess.run(["go", "build", "-o", exe, "."], cwd=ROOT / "server", check=True)
    hashed = subprocess.check_output(
        [exe, "-hash-password"], input=password, text=True
    ).strip()
    with database(work) as dsn, proxy(work, backend) as base:
        state = work / "state"
        state.mkdir(mode=0o700)
        env = dict(
            os.environ,
            NOTES_URL=base,
            NOTES_SESSION_SECRET=secrets.token_hex(32),
            NOTES_AUTH="standalone",
            STATE_DIRECTORY=str(state),
            NOTES_OWNER_PASSWORD_HASH=hashed,
            NOTES_MYSQL_DSN=dsn,
            NOTES_CARD_NUMBER="",
        )
        cmd = [
            exe,
            "-addr",
            f"{HOST}:{backend}",
            "-seed",
            "empty",
            "-dist",
            ROOT / "dist",
        ]
        with running(cmd, work, backend, env):
            pass
        with running(cmd, work, backend, env), sync_playwright() as pw:
            subprocess.run(
                [
                    "node",
                    "node_modules/vite/bin/vite.js",
                    "build",
                    "--mode",
                    "device",
                    "--outDir",
                    assets,
                ],
                cwd=ROOT,
                env=dict(os.environ, VITE_NOTES_SITE=base, VITE_NOTES_DIRECT=""),
                stdout=subprocess.DEVNULL,
                check=True,
            )
            key = subprocess.check_output(
                ["openssl", "pkey", "-in", "key", "-pubout", "-outform", "DER"],
                cwd=work,
            )
            fingerprint = base64.b64encode(hashlib.sha256(key).digest()).decode()
            browser = pw.chromium.launch(
                args=["--ignore-certificate-errors-spki-list=" + fingerprint],
                channel=os.environ.get("NOTES_BROWSER", "msedge"),
            )
            exercise(browser, base, password, assets)
            browser.close()


if __name__ == "__main__":
    if not (ROOT / "dist/sw.js").is_file():
        raise SystemExit("Run pnpm build first")
    with tempfile.TemporaryDirectory(prefix="notes-acceptance-") as folder:
        main(Path(folder).resolve())
