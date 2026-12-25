#!/usr/bin/env python3
"""Collect official Texas statutory archives and statewide rule PDFs for Mio staging."""
import argparse
import hashlib
import json
import pathlib
import subprocess
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

MANIFEST = "https://statutes.capitol.texas.gov/assets/StatuteCodeDownloads.json"
FILES = "https://tcss.legis.texas.gov/resources/"
RULES = "https://www.txcourts.gov/rules-forms/"
def download(url, path):
    if urlparse(url).scheme != "https" or urlparse(url).hostname not in (
        "statutes.capitol.texas.gov", "tcss.legis.texas.gov", "www.txcourts.gov"
    ):
        raise ValueError(f"Unexpected official source: {url}")
    tmp = path.with_suffix(path.suffix + ".part")
    subprocess.run(["curl", "--fail", "--silent", "--show-error", "--location",
                    "--proto", "=https", "--retry", "2", "--max-time", "180",
                    url, "-o", str(tmp)], check=True)
    tmp.replace(path)

class RulesLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.active = False
        self.link = None
        self.rows = []
    def handle_starttag(self, tag, attrs):
        href = dict(attrs).get("href", "")
        if tag == "a" and self.active and href.lower().endswith(".pdf"):
            self.link = [urljoin(RULES, href), ""]
    def handle_data(self, data):
        if data.strip() == "Statewide Rules":
            self.active = True
        if "Texas Court Rules: History and Process" in data:
            self.active = False
            self.link = None
        if self.link is not None:
            self.link[1] += data
    def handle_endtag(self, tag):
        if tag == "a" and self.link is not None:
            self.rows.append((self.link[0], self.link[1].strip()))
            self.link = None

class ChapterText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.body = False
        self.parts = []
    def handle_starttag(self, tag, attrs):
        if tag == "body":
            self.body = True
        if self.body and tag == "br":
            self.parts.append("\n")
    def handle_endtag(self, tag):
        if tag == "body":
            self.body = False
        if self.body and tag in ("p", "div", "tr", "h1", "h2", "h3"):
            self.parts.append("\n")
    def handle_data(self, data):
        if self.body:
            self.parts.append(data)
    def text(self):
        return "\n".join(line.strip() for line in "".join(self.parts).splitlines() if line.strip())

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("directory", type=pathlib.Path)
    ap.add_argument("--offline", action="store_true", help="Use previously downloaded files")
    args = ap.parse_args()
    root = args.directory
    root.mkdir(parents=True, exist_ok=True)
    manifest_path, rules_path = root/"manifest.json", root/"rules.html"
    if not args.offline:
        download(MANIFEST, manifest_path)
        download(RULES, rules_path)
    codes = json.loads(manifest_path.read_text(encoding="utf-8-sig"))["StatuteCode"]
    if len(codes) < 30 or not {"FA", "GV", "CN"} <= {x["code"] for x in codes}:
        raise ValueError("Unexpected statutory manifest; review manually")
    links = RulesLinks()
    links.feed(rules_path.read_text(encoding="utf-8"))
    if not {"Texas Rules of Civil Procedure", "Texas Rules of Evidence"} <= {name for _, name in links.rows}:
        raise ValueError("Priority court rule links not found")
    if len(links.rows) < 14:
        raise ValueError("Unexpected statewide rule catalog; review manually")
    def code_job(code):
        key = code["code"]
        url = urljoin(FILES, code["Html"].lstrip("/"))
        path = root/(key+".zip")
        if not args.offline:
            download(url, path)
        rows = []
        with zipfile.ZipFile(path) as z:
            if z.testzip() is not None:
                raise ValueError(f"Corrupt archive: {key}")
            for member in z.infolist():
                if not member.filename.lower().endswith((".htm", ".html")):
                    raise ValueError(f"Unexpected member: {member.filename}")
                parser = ChapterText()
                parser.feed(z.read(member).decode("utf-8-sig"))
                body = parser.text()
                if not body:
                    raise ValueError(f"Empty chapter: {key}/{member.filename}")
                rows.append({"jurisdiction":"TX","kind":"constitution" if key=="CN" else "statute",
                             "collection":code["CodeName"],"collection_key":key,
                             "document_key":member.filename,"source_url":url,
                             "body":body,"body_sha256":hashlib.sha256(body.encode()).hexdigest()})
        if not rows:
            raise ValueError(f"Empty archive: {key}")
        return rows, {"collection":key,"source_url":url,"archive_sha256":digest(path),"documents":len(rows)}
    def rule_job(item):
        url,name = item
        key = pathlib.PurePosixPath(urlparse(url).path).name
        file = root/key
        if not args.offline:
            download(url,file)
        if file.read_bytes()[:5] != b"%PDF-":
            raise ValueError(f"Not a PDF: {url}")
        text = subprocess.check_output(["pdftotext","-layout",str(file),"-"], text=True).strip()
        if len(text)<100:
            raise ValueError(f"Rule text requires review: {name}")
        row = {"jurisdiction":"TX","kind":"court_rule","collection":name,
               "collection_key":name,"document_key":key,"source_url":url,
               "body":text,"body_sha256":hashlib.sha256(text.encode()).hexdigest()}
        return [row], {"collection":name,"source_url":url,"archive_sha256":digest(file),"documents":1}
    report = []
    output = root/"documents.jsonl"
    tmp = output.with_suffix(".part")
    with tmp.open("w", encoding="utf-8") as f, ThreadPoolExecutor(max_workers=4) as pool:
        for rows, info in list(pool.map(code_job,codes))+list(pool.map(rule_job,links.rows)):
            report.append(info)
            for row in rows:
                f.write(json.dumps(row,ensure_ascii=False)+"\n")
            print(info["collection"],info["documents"],flush=True)
    tmp.replace(output)
    snapshot = {"collected_at":datetime.now(timezone.utc).isoformat(),
                "offline_reparse":args.offline,"collections":report,
                "documents":sum(x["documents"] for x in report)}
    (root/"snapshot.json").write_text(json.dumps(snapshot,indent=2),encoding="utf-8")
    print("Staged",snapshot["documents"],"documents; no production database writes.")

if __name__ == "__main__":
    main()
