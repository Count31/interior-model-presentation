import argparse,json,math
from pathlib import Path
from shapely.geometry import LineString
from shapely.ops import unary_union,polygonize


def build(d):
 assert isinstance(d['height'],(float,int)) and math.isfinite(d['height']), 'Invalid world section height'
 lines=[]
 for o in d['sections']:
  for s in o['segments']:
   assert len(s)==4 and all(math.isfinite(v) for v in s), 'Invalid wall section segment'
   q=[(round(s[i],5),round(s[i+1],5)) for i in [0,2]]
   if math.dist(*q)>1e-6:lines.append(LineString(q))
 loops=[];areas=[]
 for poly in polygonize(unary_union(lines)):
  if poly.area<.00001:continue
  loops.append([list(p) for p in list(poly.exterior.coords)[:-1]]);areas.append(poly.area)
 assert loops,f"No closed wall section cap found for {d.get('id','the floor')}; repair source geometry before claiming capped walls"
 return {'height':d['height'],'loops':loops,'area':sum(areas),'method':'polygonize actual transformed wall triangle intersections; 0.01mm endpoint rounding'}


p=argparse.ArgumentParser();p.add_argument('project');a=p.parse_args();root=Path(a.project)
d=json.loads((root/'source/wall-sections.json').read_text(encoding='utf8'))
if 'levels' in d:
 levels=d['levels'];seen=set();caps=[]
 assert isinstance(levels,list) and len(levels)>=2,'Expected at least two section levels'
 for level in levels:
  k=level['id']
  assert isinstance(k,str) and k.strip() and k not in seen,'Duplicate or invalid section level ID'
  seen.add(k);caps.append({'id':k,**build(level)})
 result={'levels':caps}
else:
 result=build(d);caps=[result]
(root/'data').mkdir(exist_ok=True)
(root/'data/caps.json').write_text(json.dumps(result,indent=2),encoding='utf8')
print(json.dumps({'capLoops':sum(len(v['loops']) for v in caps),'capAreaM2':sum(v['area'] for v in caps)}))

