import zipfile,base64,io,json,re,collections,pathlib
from PIL import Image,ImageOps,ImageDraw
P=pathlib.Path(__file__).parent
def read(n):
 z=zipfile.ZipFile(P/f'c{n}.zip')
 h=z.read('playwright-report/index.html')
 inner=zipfile.ZipFile(io.BytesIO(base64.b64decode(h.split(b'<template id="playwrightReportBase64">data:application/zip;base64,')[-1].split(b'</template>')[0])))
 stats=json.loads(inner.read('report.json'))['stats']
 cases=[];rules=collections.defaultdict(lambda: {'tests':set(),'nodes':0,'examples':collections.Counter(),'scenarios':set(),'impact':set()});focus=[];fails=[];overflows=[];missing=collections.Counter();caps={}
 for entry in inner.namelist():
  if entry=='report.json':continue
  j=json.loads(inner.read(entry))
  if j['fileName'] not in ['design-full-pages.spec.ts','design-audit.spec.ts']:continue
  for t in j['tests']:
   if t['outcome']=='skipped': continue
   title=t['title']; scenario=title.rsplit(' ',2)[0].replace('route réelle ','').replace('audit ','');size,theme=title.rsplit(' ',2)[1:]
   result=t['results'][-1];att={a['name']:a for a in result['attachments']};case={'title':title,'scenario':scenario,'size':size,'theme':theme,'outcome':t['outcome'],'rules':[]}
   for key,a in att.items():
    if key.startswith('capture') and a.get('path'):caps[title]=a['path']
    if key.startswith('axe') and a.get('body'):
     axe=json.loads(a['body']);case['axe']=True;case['rules']=[v['id'] for v in axe['violations']]
     for v in axe['violations']:
      r=rules[v['id']];r['tests'].add(title);r['nodes']+=len(v['nodes']);r['scenarios'].add(scenario);r['impact'].add(v['impact'])
      for node in v['nodes']:
       target=str(node['target']);r['examples'][target]+=1
    if key=='route-diagnostic':
     d=json.loads(a['body']);case['diagnostic']=d
     for m in d.get('missingApi',[]):missing[m]+=1
     met=d.get('metrics') or {}
     if met.get('documentWidth',0)>met.get('width',0)+1:overflows.append([title,met])
    if key=='modal-focus-diagnostic':
     d=json.loads(a['body']);d['title']=title;focus.append(d)
   if t['outcome']=='unexpected':
    fails.append(title)
   cases.append(case)
 result={'stats':stats,'audit':dict(collections.Counter(c['outcome'] for c in cases)),'axe_reports':sum(c.get('axe',False) for c in cases),'axe_clean':sum(c.get('axe',False) and not c['rules'] for c in cases),'rules':[dict(rule=k,tests=len(v['tests']),nodes=v['nodes'],scenarios=sorted(v['scenarios']),impact=sorted(str(x) for x in v['impact']),examples=v['examples'].most_common(8)) for k,v in sorted(rules.items(),key=lambda x:-len(x[1]['tests']))],'focus':focus,'fails':fails,'overflows':overflows,'missing':missing.most_common(),'cases':cases}
 (P/f'analysis{n}.json').write_text(json.dumps(result,ensure_ascii=False))
 print(n,stats,result['audit'],'axe',result['axe_reports'],'clean',result['axe_clean'],'captures',len(caps),'focus',len(focus),'overflow',len(overflows),'missing',len(missing))
 print('rules',[(x['rule'],x['tests'],x['nodes'],x['impact'],x['examples'][:2]) for x in result['rules']])
 print('focus issues',collections.Counter((d['initial']['semanticDialogs']>0,d['initial']['focusInside'],all(x['insideDialog'] for x in d['tabSequence']),d['headingVisibleAfterEscape']>0) for d in focus))
 print('overflow',overflows[:20])
 if n==10:
  wanted=['dashboard','affaires','affaire-pro','affaire-det','affaire-aor','modal-contact','modal-affaire','modal-os','modal-modele-projet','onboarding-etape-3','bibliotheque-article','ao-competition','affaires-chargement','affaires-erreur-api']
  shots=[]
  for key in wanted:
   for size,theme in [('desktop','light'),('mobile','dark')]:
    title=f'route réelle {key} {size} {theme}'
    if title in caps:shots.append((title,Image.open(io.BytesIO(z.read('playwright-report/'+caps[title]))).convert('RGB')))
  for x in z.namelist():
   if 'retry' not in x and x.endswith('test-failed-1.png') and ('tablet-light' in x or 'desktop-light' in x):
    shots.append((x.split('/')[1],Image.open(io.BytesIO(z.read(x))).convert('RGB')))
  for i in range(0,len(shots),8):
   sheet=Image.new('RGB',(1400,4*290),'#d9e1e9');d=ImageDraw.Draw(sheet)
   for j,(label,im) in enumerate(shots[i:i+8]):
    x=j%2*700;y=j//2*290;d.text((x+10,y+6),label[:95],fill='black');im=ImageOps.contain(im,(680,255));sheet.paste(im,(x+10,y+27))
   sheet.save(P/f'contact{i//8}.png')
  for title in ['route réelle modal-contact mobile light','route réelle affaire-pro desktop light','route réelle dashboard desktop light','route réelle modal-affaire desktop light','route réelle affaires-erreur-api desktop light']:
   if title in caps:(P/(title.replace('route réelle ','').replace(' ','-')+'.png')).write_bytes(z.read('playwright-report/'+caps[title]))
 return result
for n in [9,10]:read(n)
