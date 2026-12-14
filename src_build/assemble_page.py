#!/usr/bin/env python3
"""Assemble index.html (in the parent folder) from head.html + core.js + ui.js.
Run from anywhere:  python3 src_build/assemble_page.py
The data pack india_rail_coo_data.js is loaded by the page at run time and is not rebuilt here
(build_data.py rebuilds it from the datameet railways and maps repositories)."""
from pathlib import Path
here = Path(__file__).resolve().parent
head = (here / 'head.html').read_text(encoding='utf-8')
cut = head.index('<div class="app" id="app">')
doc = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
       '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
       '<style>body{margin:0}img{max-width:100%}</style>\n' + head[:cut] + '</head>\n<body>\n' + head[cut:] +
       '<script src="india_rail_coo_data.js"></script>\n<script>\n' + (here / 'core.js').read_text(encoding='utf-8') +
       '</script>\n<script>\n' + (here / 'ui.js').read_text(encoding='utf-8') + '</script>\n</body>\n</html>\n')
out = here.parent / 'index.html'
out.write_text(doc, encoding='utf-8')
print('wrote', out, len(doc), 'bytes')
