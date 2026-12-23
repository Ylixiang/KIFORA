"""Download pinned ONNX and tokenizer data for optional offline semantic retrieval."""

import hashlib
import os
from pathlib import Path
import tempfile
import requests

HOME = Path(
    os.environ.get("KIFORA_HOME", Path.home() / ".kifora-agent")
).expanduser()
MODEL = "Xenova/paraphrase-multilingual-MiniLM-L12-v2"
REVISION = "2c4055b12046f11709e9df2c122e59ffbdc2f900"
FILES = {
    "tokenizer.json": "b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441",
    "onnx/model_quantized.onnx": "66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc",
}


def install():
    target = HOME / "minilm"
    target.mkdir(mode=0o700, parents=True, exist_ok=True)
    for name, checksum in FILES.items():
        dest = target / Path(name).name
        if dest.exists() and hashlib.sha256(dest.read_bytes()).hexdigest() == checksum:
            continue
        with tempfile.NamedTemporaryFile(dir=target, delete=False) as out:
            f = Path(out.name)
            try:
                with requests.get(
                    f"https://huggingface.co/{MODEL}/resolve/{REVISION}/{name}",
                    stream=True,
                    timeout=(8, 90),
                ) as r:
                    if r.status_code != 200:
                        raise RuntimeError("Model file unavailable, HTTP " + str(r.status_code))
                    for part in r.iter_content(262144):
                        out.write(part)
                        if out.tell() > 125_000_000:
                            raise ValueError("oversize file")
                    out.flush()
                    if hashlib.sha256(f.read_bytes()).hexdigest() != checksum:
                        raise ValueError("checksum mismatch")
                    f.replace(dest)
                    print(dest.name, dest.stat().st_size, flush=True)
            finally:
                f.unlink(missing_ok=True)


if __name__ == "__main__":
    install()
