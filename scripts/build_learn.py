#!/usr/bin/env python3
"""Turns the learn articles captured from Rails (goldens/pages) into src/web/learn.json.
   python3 -I scripts/build_learn.py"""
import glob, html, json, os, re
here = os.path.dirname(os.path.abspath(__file__))
out = {}
for f in sorted(glob.glob(os.path.join(here, "../goldens/pages/learn*.html"))):
    t = open(f).read()
    slug = os.path.basename(f)[:-5].replace("learn_", "") if "learn_" in f else ""
    main = re.search(r"<main>(.*?)</main>", t, re.S)[1].strip()
    main = re.sub(r'<p class="welcome-signin">\s*Already saved your chart\?.*?</p>', '', main, flags=re.S)
    meta = lambda p: html.unescape((re.search(rf'<meta (?:name|property)="{p}" content="([^"]*)"', t) or [None, ""])[1])
    ld = re.search(r'<script type="application/ld\+json">(.*?)</script>', t, re.S)
    main = re.sub(r'href="/session/new[^"]*"', 'href="/connect"', main)
    out[slug] = {"title": html.unescape(re.search(r"<title>(.*?)</title>", t, re.S)[1].strip()), "og": meta("og:title"), "description": meta("description"), "main": main, "ld": ld[1].strip() if ld else ""}
    for bad in re.findall(r"(?i)[^.<>]{0,60}(?:sign up|sign in|your email|free account|create an account)[^.<>]{0,60}", main): print(slug or "index", "→", " ".join(bad.split()))
    for link in set(re.findall(r'href="(/[^"#]*)', main)): 
        if not link.startswith("/learn") and link not in ("/", "/connect"): print(slug, "links to", link)
json.dump(out, open(os.path.join(here, "../src/web/learn.json"), "w"), ensure_ascii=False, indent=0)
print(len(out), "pages")
