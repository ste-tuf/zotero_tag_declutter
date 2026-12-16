#!/usr/bin/env python3
"""Local embedding server for Tag Declutter (fallback from ADR 0001).

Use it only if the model cannot run inside Zotero. It listens on 127.0.0.1
only and answers POST /embed {"texts": [...]} with {"vectors": [[...], ...]}.

    pip install sentence-transformers
    python tools/embed_server.py --model /path/to/paraphrase-multilingual-MiniLM-L12-v2

Then in Zotero (Tools > Developer > Run JavaScript):

    await Zotero.TagDeclutter.api.configureEmbedding({ backend: "http" })
"""
import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from sentence_transformers import SentenceTransformer


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", required=True, help="local folder of a sentence-transformers model")
    ap.add_argument("--port", type=int, default=8765)
    args = ap.parse_args()

    model = SentenceTransformer(args.model, local_files_only=True)

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            if self.path != "/embed":
                self.send_error(404)
                return
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            texts = body.get("texts", [])
            vectors = model.encode(texts, normalize_embeddings=True).tolist() if texts else []
            out = json.dumps({"vectors": vectors}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)

        def log_message(self, *a) -> None:  # quiet
            pass

    print(f"Tag Declutter embedding server on http://127.0.0.1:{args.port}/embed")
    ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
