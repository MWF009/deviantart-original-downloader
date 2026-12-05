import http.server, socketserver, pathlib

HARNESS = pathlib.Path(r"C:\Users\MWF009\Documents\工具\deviantart-downloader\test\harness2\index.html")
SCRIPT = pathlib.Path(r"C:\Users\MWF009\Documents\工具\deviantart-downloader\deviantart-original-downloader.user.js")
IMAGE = pathlib.Path(r"C:\Users\MWF009\Downloads\e01d4993-58df-4d89-bdff-67e52292dd17.jpg")


class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        p = self.path.split("?")[0]
        if p.startswith("/file/"):
            body = IMAGE.read_bytes()
            ctype = "image/jpeg"
        elif p.endswith(".user.js"):
            body = SCRIPT.read_bytes()
            ctype = "application/javascript; charset=utf-8"
        else:
            body = HARNESS.read_bytes()
            ctype = "text/html; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


with socketserver.TCPServer(("127.0.0.1", 8766), H) as s:
    print("serving 8766", flush=True)
    s.serve_forever()
