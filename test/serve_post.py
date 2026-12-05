import sys
from http.server import BaseHTTPRequestHandler, HTTPServer

OUT = sys.argv[1] if len(sys.argv) > 1 else "live_snapshot.html"


class H(BaseHTTPRequestHandler):
    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        data = self.rfile.read(n)
        with open(OUT, "wb") as f:
            f.write(data)
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        print("saved", len(data), "bytes", flush=True)

    def log_message(self, *a):
        pass


HTTPServer(("127.0.0.1", 8766), H).serve_forever()
