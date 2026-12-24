import json,hashlib,re,zipfile,pathlib,collections,fitz
from lxml import html
P=pathlib.Path('.')
sources=json.loads((P/'sources.json').read_text())
rows=[]
def add(code,kind,num,title,citation,url,body,edition,sha):
 body=body.strip()
 if not body:return
 rows.append(dict(id=f'tx:{kind}:{code}:{num}',jurisdiction='TX',authority_type=kind,code=code,section_number=num,title=title,citation=citation,source_url=url,body=body,source_edition=edition,source_sha256=sha))
def sha(b):return hashlib.sha256(b).hexdigest()
def plain(s):
 tree=html.fromstring('<div>'+s+'</div>')
 for br in tree.xpath('.//br'):br.tail='\n'+(br.tail or '')
 for p in tree.xpath('.//p|.//div'):p.tail='\n'+(p.tail or '')
 return '\n'.join(x.strip() for x in tree.text_content().splitlines() if x.strip())
z=zipfile.ZipFile('CN.htm.zip')
for name in z.namelist():
 raw=z.read(name).decode('utf-8-sig')
 stem=name.lower().removesuffix('.htm'); article=stem.split('.')[-1]
 body=raw.split('<body>',1)[-1].split('</body>',1)[0]
 # Each named anchor is immediately followed by an official section heading link.
 pat=re.compile(r'<p[^>]*>\s*<a name="([^"]+)"></a>(?:<a name="[^"]+"></a>)*\s*</p>(?=.{0,1000}?href="https://statutes\.capitol\.texas\.gov/Docs/CN/htm/[^"]+#\1")',re.S)
 ms=list(pat.finditer(body)); base='https://statutes.capitol.texas.gov/Docs/CN/htm/'+name
 if not ms:
  add('CN','constitution',article,'Texas Constitution — '+article,'Tex. Const. '+article,base,plain(body),'Official Texas Legislature archive (retrieved 2026-12-23)',sha(z.read(name)));continue
 pre=plain(body[:ms[0].start()])
 if pre:add('CN','constitution',article+'-intro','Texas Constitution — Article '+article+' introduction','Tex. Const. art. '+article,base,pre,'Official Texas Legislature archive (retrieved 2026-12-23)',sha(z.read(name)))
 for i,m in enumerate(ms):
  key=m.group(1); chunk=body[m.start():ms[i+1].start() if i+1<len(ms) else len(body)]
  txt=plain(chunk); head=re.search(r'<a[^>]+href="https://statutes\.capitol\.texas\.gov/Docs/CN/htm/[^"]+#'+re.escape(key)+r'"[^>]*>(.*?)</a>',chunk,re.S)
  title=plain(head.group(1)) if head else key
  add('CN','constitution',key,'Texas Constitution — Article '+article+' '+title,'Tex. Const. art. '+article+', § '+key.split('.',1)[-1],base+'#'+key,txt,'Official Texas Legislature archive (retrieved 2026-12-23)',sha(z.read(name)))
def rule_rows(code,name,url,pages,start,pat,stop=None):
 stop=len(pages) if stop is None else stop
 # Maintain PDF page references as offsets while joining page texts.
 pieces=[]; offsets=[]; offset=0
 for p in range(start,stop):
  offsets.append((offset,p+1)); pieces.append(pages[p]+'\n');offset+=len(pieces[-1])
 t=''.join(pieces)
 matches=list(re.finditer(pat,t,re.M))
 seen=collections.Counter(m.group(1).lower() for m in matches)
 if not matches or any(v>1 for v in seen.values()):return False
 for i,m in enumerate(matches):
  n=m.group(1); title=m.group(2).strip(); pg=max(p for pos,p in offsets if pos<=m.start())
  end=matches[i+1].start() if i+1<len(matches) else len(t)
  add(code,'rule',n.lower(),name+' — Rule '+n+' '+title,name+' Rule '+n,url+'#page='+str(pg),t[m.start():end],edition,source_hash)
 # Preserve any introductory text, table of contents excluded.
 if t[:matches[0].start()].strip():add(code,'rule','intro',name+' — introduction',name,url+'#page='+str(start+1),t[:matches[0].start()],edition,source_hash)
 return True
for item in sources:
 name=item['collection'];url=item['source_url']
 if name=='CN':continue
 file=P/url.rsplit('/',1)[-1];source_hash=sha(file.read_bytes())
 pages=file.with_suffix('.txt').read_text().split('\f')
 edition='Official Texas Judicial Branch publication (retrieved 2026-12-23)'
 codes={'Texas Rules of Civil Procedure':'TRCP','Texas Rules of Evidence':'TRE','Texas Rules of Appellate Procedure':'TRAP'}
 code=codes.get(name,name)
 ok=False; end=len(pages)
 if code=='TRCP':
  ok=rule_rows(code,name,url,pages,18,r'^\s*RULE\s+(\d+[a-zA-Z-]*)\.\s+([^\n]+)')
 elif code=='TRE':
  edition+='; edition cover states effective July 2, 2026'
  ok=rule_rows(code,name,url,pages,3,r'^Rule\s+(\d+)\.\s+([^\n]+)')
 elif code=='TRAP':
  edition+='; updated with amendments effective February 6, 2026'
  d=fitz.open(file); ordered=[]
  for i,p in enumerate(d):
   if not 14<=i<113:ordered.append('');continue
   if i==14:top='TEXAS RULES OF APPELLATE PROCEDURE\n';y=160
   else:top='';y=0
   ordered.append(top+'\n'.join(p.get_text(clip=fitz.Rect(a,y,b,740),sort=True) for a,b in [(0,306),(306,612)]))
  ok=rule_rows(code,name,url,ordered,14,r'^\s*Rule\s+(\d+[a-z]?)\.\s+([^\n]+)',113)
  if ok:
   for p in range(113,len(pages)):
    add(code,'rule','appendix-page-'+str(p+1),name+' — Appendix PDF page '+str(p+1),name+' Appendix, PDF p. '+str(p+1),url+'#page='+str(p+1),pages[p],edition,source_hash)
 # For variable formatting, preserve page-level text instead of guessing boundaries.
 if not ok:
  if code=="TRAP":pages=[*pages[:14],*ordered[14:113],*pages[113:]]
  for p in range(len(pages)):
   add(code,'rule','page-'+str(p+1),name+' — PDF page '+str(p+1),name+', PDF p. '+str(p+1),url+'#page='+str(p+1),pages[p],edition,source_hash)
 print(name,'rule-level' if ok else 'page-level')
seen=collections.Counter()
for r in rows:
 seen[r["id"]]+=1
 if seen[r["id"]]>1:
  r["source_edition"]+="; multiple source entries for this provision; verify applicable version"
  r["id"]+=":variant-"+str(seen[r["id"]])
print("duplicate provisions",sum(v-1 for v in seen.values() if v>1))
print(collections.Counter(x['code'] for x in rows))
print('sample',[(r['id'],r['title'][:100],len(r['body'])) for r in rows if r['id'] in ['tx:constitution:CN:1.19','tx:rule:TRCP:11','tx:rule:TRE:403','tx:rule:TRAP:9']])
# Batches limited in bytes and rows; connector JSON path.
for f in P.glob('batch-*.json'):f.unlink()
batch=[];size=0;k=0
for row in rows:
 l=len(json.dumps(row,ensure_ascii=False).encode())
 if batch and (size+l>110000 or len(batch)>=45):
  (P/f'batch-{k:03}.json').write_text(json.dumps(batch,ensure_ascii=False));k+=1;batch=[];size=0
 batch.append(row);size+=l
if batch:(P/f'batch-{k:03}.json').write_text(json.dumps(batch,ensure_ascii=False))
print('total',len(rows),'batches',k+1)
