#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
本地日志服务：接收扩展 POST 过来的日志行，追加写入 logs/spotify-ad-muter.log
运行：python log-server.py     监听：http://127.0.0.1:8790
"""
import http.server
import os
import time

BASE = os.path.dirname(os.path.abspath(__file__))
LOG_DIR = os.path.join(BASE, "logs")
LOG_FILE = os.path.join(LOG_DIR, "spotify-ad-muter.log")
os.makedirs(LOG_DIR, exist_ok=True)


class Handler(http.server.BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n).decode("utf-8", "replace").strip()
        if body:
            with open(LOG_FILE, "a", encoding="utf-8") as f:
                f.write(body + "\n")
        self.send_response(200)
        self._cors()
        self.end_headers()
        self.wfile.write(b"ok")

    def do_GET(self):
        if self.path.startswith("/tail"):
            try:
                with open(LOG_FILE, "r", encoding="utf-8", errors="replace") as f:
                    lines = f.readlines()[-200:]
            except OSError:
                lines = []
            data = "".join(lines).encode("utf-8")
        else:
            data = b"spotify-ad-muter log server"
        self.send_response(200)
        self._cors()
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8790), Handler)
    print("listening on http://127.0.0.1:8790 ->", LOG_FILE)
    srv.serve_forever()
