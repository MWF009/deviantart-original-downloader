import http.server, socketserver, pathlib

HARNESS = pathlib.Path(r"C:\Users\MWF009\Documents\工具\deviantart-downloader\test\harness\index.html")
SCRIPT = pathlib.Path(r"C:\Users\MWF009\Documents\工具\deviantart-downloader\deviantart-original-downloader.user.js")


class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?")[0]
        if path.endswith(".user.js"):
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


with socketserver.TCPServer(("127.0.0.1", 8765), H) as httpd:
    print("serving on 8765", flush=True)
    httpd.serve_forever()
