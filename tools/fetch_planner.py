"""Optional, local-only multilingual intent classification. No remote model code."""

from pathlib import Path
import os, hashlib, tempfile, requests

HOME = Path(
    os.environ.get("KIFORA_HOME", Path.home() / ".kifora-agent")
).expanduser()
MODEL = "mlx-community/Qwen3-1.7B-4bit"
REV = "3b1b1768f8f8cf8351c712464f906e86c2b8269e"


def install():
    root = HOME / "qwen3"
    root.mkdir(exist_ok=True, parents=True, mode=0o700)
    for name in (
        "config.json",
        "tokenizer_config.json",
        "tokenizer.json",
        "added_tokens.json",
        "special_tokens_map.json",
        "model.safetensors.index.json",
        "model.safetensors",
    ):
        target = root / name
        expected = {
            "model.safetensors": "0e86d9677e519323849eac1bc272caae88567a481ff188c431f70be543d9995f",
            "tokenizer.json": "aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4",
        }.get(name)
        if target.is_file() and (
            not expected
            or hashlib.file_digest(open(target, "rb"), "sha256").hexdigest() == expected
        ):
            continue
        with tempfile.NamedTemporaryFile(dir=root, delete=False) as out:
            f = Path(out.name)
            try:
                sha = hashlib.sha256()
                with requests.get(
                    f"https://huggingface.co/{MODEL}/resolve/{REV}/{name}",
                    timeout=(12, 90),
                    stream=True,
                ) as r:
                    if r.status_code != 200:
                        raise RuntimeError("Model file unavailable, HTTP " + str(r.status_code))
                    for part in r.iter_content(524288):
                        out.write(part)
                        sha.update(part)
                        if out.tell() > (970000000 if expected else 500000):
                            raise ValueError("Unexpected file size")
                    out.flush()
                    if expected and sha.hexdigest() != expected:
                        raise ValueError("Model checksum failed")
                    f.replace(target)
                    print(name, target.stat().st_size, flush=True)
            finally:
                f.unlink(missing_ok=True)


if __name__ == "__main__":
    install()
