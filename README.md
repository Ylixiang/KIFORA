# KIFORA

**Knowledge Integration and Feedback-guided Objective Revision Agent**

[中文说明](README.zh-CN.md)

KIFORA is a bilingual local research assistant. It links questions to source passages, keeps project decisions with their evidence, and helps a researcher check whether a screening metric still tracks the outcome of interest as measurements accumulate.

This repository contains the standalone agent from KIFORA 5.2. It starts with an empty project. Study data, manuscript analyses, remote compute jobs and model weights are outside this distribution.

## Run locally

Use Python 3.13 and a modern browser. From the repository directory on macOS or Linux, run

```sh
python3.13 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python kifora.py --open
```

On Windows use `py -3.13 -m venv .venv` and replace `.venv/bin/python` with `.venv\Scripts\python.exe`. To open the page manually, omit `--open` and use the loopback address printed in the terminal. Use `--port 8765` for a fixed port. Stop the service with Ctrl+C.

## Try the agent

1. **Research** — Choose English or Chinese and create a project. Ask a question against the current project. If there are no sources, the report indicates that evidence is missing.
2. **Library** — Import a text PDF, DOCX, XLSX, CSV, TSV, Markdown or text file. Review the matching passages and their locations. Text extraction does not include OCR.
3. **Objectives** — Download the blank template and load measurements with an identifier, a round and two or more numeric measurements. Choose the proxy and outcome, check groups and review one group at a time. Compare cutoffs, save a version and record a decision. A change in the observed association is descriptive. Adopting an interpretation requires a user decision.
4. **Evidence graph and memory** — Inspect the supporting records and reopen reports or notes within the project.

## Storage and public queries

The service listens on `127.0.0.1` for a single local user. Keep it on loopback. It stores extracted text, report history, decisions and cached provider responses under `~/.kifora-agent`. Set `KIFORA_HOME` to an isolated directory to use a different store. Anyone with access to the local service or store may be able to read these records.

Public search is off at startup. When enabled, review the separate public query fields before submitting. Selected providers may receive search terms, enzyme names, EC numbers, DOIs or related publication identifiers. Keep confidential information out of those fields. Provider requests can fail or require credentials. Supply optional credentials through the process environment only (`OPENALEX_API_KEY`, `BRENDA_EMAIL`, `BRENDA_PASSWORD`).

## Optional components

The base installation uses lexical retrieval and rule-based intent recognition. The following commands make external downloads only when invoked.

- `.venv/bin/python tools/ec_names.py --refresh` builds an optional local EC name index from ExPASy ENZYME.
- For semantic retrieval, install `requirements-semantic.txt` in the same environment and run `.venv/bin/python tools/fetch_encoder.py` to fetch the multilingual MiniLM encoder.
- For optional local intent classification on supported Apple Silicon systems, create a separate environment at `$KIFORA_HOME/planner-env` (default parent `~/.kifora-agent`). Install `requirements-planner-mac.txt` there and run `.venv/bin/python tools/fetch_planner.py` from the repository. The agent falls back to rules when the planner is unavailable.

## Offline tests

Run from the repository root. The JavaScript tests use Node.js and its built-in test runner. Provider tests use local fixtures.

```sh
.venv/bin/python -m unittest discover -s tests
node --test tests/*.cjs
```
