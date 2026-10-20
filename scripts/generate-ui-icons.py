"""Render the project's small code-drawn navigation icons (not photo assets)."""
from pathlib import Path
from PIL import Image, ImageDraw
import math
out=Path(__file__).resolve().parents[1]/'miniprogram/images/ui'
out.mkdir(exist_ok=True)
S=4
for name in ['home','heart','album']:
    for active in [False,True]:
        color='#ae6e86' if active else '#7a7182'
        img=Image.new('RGBA',(64*S,64*S)); d=ImageDraw.Draw(img)
        def line(points): d.line([(x*S,y*S) for x,y in points],fill=color,width=3*S,joint='curve')
        if name=='home':
            points=[(10,29),(32,9),(54,29),(54,55),(39,55),(39,38),(25,38),(25,55),(10,55),(10,29)]
            if active: d.polygon([(x*S,y*S) for x,y in points],fill=color)
            else: line(points)
        elif name=='heart':
            points=[]
            for i in range(101):
                t=2*math.pi*i/100
                x=32+1.42*16*math.sin(t)**3
                y=29-1.42*(13*math.cos(t)-5*math.cos(2*t)-2*math.cos(3*t)-math.cos(4*t))
                points.append((x,y))
            if active: d.polygon([(x*S,y*S) for x,y in points],fill=color)
            else: line(points)
        else:
            d.rounded_rectangle([9*S,10*S,55*S,54*S],radius=5*S,outline=color,width=3*S,fill=color if active else None)
            stroke='#ffffff' if active else color
            d.ellipse([18*S,18*S,26*S,26*S],fill=stroke)
            d.line([(12*S,48*S),(29*S,31*S),(37*S,39*S),(47*S,29*S),(53*S,36*S)],fill=stroke,width=3*S,joint='curve')
        img.resize((64,64),Image.Resampling.LANCZOS).save(out/(name+('-active' if active else '')+'.png'))

# Small interface marks: consistent 3 px rounded lines, transparent background.
for name in ['back','close','calendar','sparkle','hug','lock','pencil','flower','link','person','settings','check']:
    img=Image.new('RGBA',(64*S,64*S)); d=ImageDraw.Draw(img); color='#a36e89'
    def stroke(points,fill=color,width=3):
        d.line([(x*S,y*S) for x,y in points],fill=fill,width=width*S,joint='curve')
    def oval(box,fill=None): d.ellipse([v*S for v in box],outline=color,width=3*S,fill=fill)
    if name=='back': stroke([(40,12),(20,32),(40,52)])
    elif name=='close': stroke([(18,18),(46,46)]); stroke([(46,18),(18,46)])
    elif name=='calendar':
        d.rounded_rectangle([10*S,15*S,54*S,55*S],radius=7*S,outline=color,width=3*S)
        stroke([(10,27),(54,27)]); stroke([(21,8),(21,21)]); stroke([(43,8),(43,21)])
        oval((22,35,28,41),color); oval((37,35,43,41),color)
    elif name=='sparkle':
        stroke([(32,8),(38,25),(55,32),(38,39),(32,56),(25,39),(8,32),(25,25),(32,8)])
        stroke([(52,8),(52,17)]); stroke([(47,12),(57,12)])
    elif name=='hug':
        oval((13,11,28,26)); oval((36,11,51,26));
        d.arc([7*S,24*S,36*S,56*S],180,345,fill=color,width=3*S)
        d.arc([28*S,24*S,57*S,56*S],195,360,fill=color,width=3*S)
        stroke([(13,34),(24,45),(39,37)]); stroke([(51,34),(40,45),(25,37)])
    elif name=='lock':
        d.arc([19*S,8*S,45*S,40*S],180,360,fill=color,width=3*S)
        d.rounded_rectangle([13*S,27*S,51*S,56*S],radius=7*S,outline=color,width=3*S); stroke([(32,38),(32,45)])
    elif name=='pencil': stroke([(14,39),(41,12),(52,23),(25,50),(12,52),(14,39),(25,50)]); stroke([(35,18),(46,29)])
    elif name=='flower':
        for x,y in [(32,13),(48,25),(42,44),(22,44),(16,25)]: oval((x-9,y-9,x+9,y+9))
        oval((24,24,40,40), '#f4e4eb')
    elif name=='link':
        d.arc([8*S,21*S,37*S,45*S],70,290,fill=color,width=3*S)
        d.arc([27*S,21*S,56*S,45*S],250,470,fill=color,width=3*S); stroke([(22,33),(42,33)])
    elif name=='person':
        oval((22,8,42,28)); d.arc([12*S,28*S,52*S,66*S],180,360,fill=color,width=3*S)
    elif name=='settings':
        oval((21,21,43,43))
        for i in range(8):
            a=i*math.pi/4;stroke([(32+18*math.cos(a),32+18*math.sin(a)),(32+25*math.cos(a),32+25*math.sin(a))])
    elif name=='check': stroke([(12,33),(26,47),(53,18)])
    img.resize((64,64),Image.Resampling.LANCZOS).save(out/(name+'.png'))
