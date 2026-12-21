#!/usr/bin/env python3
"""Une src/ en loop/index.html (un solo archivo). Uso: python3 loop/src/build.py"""
import datetime, pathlib, re
D = pathlib.Path(__file__).parent
r = lambda n: (D / n).read_text(encoding='utf-8')
out = D.parent / 'index.html'
hoy = datetime.date.today().strftime('%Y%m%d')
m = re.search(r'name="loop-version" content="(\d{8})(\d\d)"', out.read_text(encoding='utf-8')) if out.exists() else None
ver = hoy + ('%02d' % (int(m[2]) + 1) if m and m[1] == hoy else '01')
out.write_text(f'''<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta name="loop-version" content="{ver}"><meta name="theme-color" content="#000000">
<title>CDJ Loop</title><link rel="icon" href="icon-192.png">
<style>
{r('fonts.css')}
{r('app.css')}</style></head><body>
{r('body.html')}
<script type="text/plain" id="wk">
{r('worklet.js')}</script>
<script>
{r('shared.js')}
{r('app.js')}</script>
</body></html>
''', encoding='utf-8')
print('index.html', ver, out.stat().st_size)
