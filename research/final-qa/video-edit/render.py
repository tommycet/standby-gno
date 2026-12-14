"""Reproduce the captioned evidence edit; needs ffmpeg/ffprobe and Pillow. No network or chain writes."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import subprocess, json, hashlib
ROOT=Path(__file__).resolve().parents[3]
BASE=ROOT/'research/final-qa'
OUT=BASE/'video-edit'
FONT='/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
initial=next((BASE/'onyx-interrupted-browser').glob('winning-flow-the-judge*/video.webm'))
continuation=next((BASE/'onyx-reward-interruption-browser').glob('winning-flow-the-judge*/video.webm'))
reward=next((BASE/'onyx-reward-interruption-browser').glob('winning-flow-the-judge*/reward-client-video/*.webm'))
paid=BASE/'onyx-browser/03-mara-paid-desktop.png'
reward_paid=BASE/'onyx-browser/06-alice-reward-paid.png'
for name,source,box in [('paid',paid,(0,0,1440,1000)),('reward-paid',reward_paid,(0,0,1440,1000)),('reward-receipt',reward_paid,(0,1370,1440,2370))]:
 Image.open(source).crop(box).save(OUT/(name+'.png'))
scenes=[
 ('opening',OUT/'paid.png',0,6,True,'STANDBY | Change who waits.','A fixed source commitment. New principal holders. Original rewards retained.'),
 ('consent',initial,38,8,False,'01 | Agree the complete exchange.','Mara funds 0.90 + 0.60 compensation and a 0.10 fee separately from principal.'),
 ('exchange',initial,46,5,False,'02 | Rights changed. Payment is still due.','65 earlier / 35 later. Alice and Bob accept the later principal. Source dates stay fixed.'),
 ('fee-control',continuation,24,4,False,'03 | Exact consent is enforceable.','An altered fee was refused; the original fee succeeded on that same authorized batch.'),
 ('collection',continuation,28,5,False,'04 | Collect after actual source maturity.','Elapsed-time cut: real chain time passed the recorded release. No clock acceleration.'),
 ('paid',OUT/'paid.png',0,8,True,'65 mGNOT gross principal paid to Mara.','Bob retains a tagged 5 reserve; the later 100 stays uncollected and source-backed.'),
 ('reward',reward,3,3,False,'05 | Alice has zero original principal — and her original reward.','A fresh browser context discovers the same public entitlement and signs withdrawal.'),
 ('recovery',OUT/'reward-paid.png',0,8,True,'The payment committed; its immediate receipt read failed.','The exact transaction hash was reconciled read-only. No second payment was signed.'),
 ('receipt',OUT/'reward-receipt.png',0,8,True,'Public block 1695976, transaction index 2: 2,000 ugnot to Alice.','The recovered native receipt matches her 2 mGNOT paid reward and zero remaining credit.'),
 ('closing',OUT/'reward-paid.png',0,7,True,'Her principal moved. The reward stayed hers.','Both payouts, source backing, exact-fee control and refused replay are linked in the evidence.')
]
manifest=[]
for i,(name,source,start,duration,still,title,subtitle) in enumerate(scenes):
 overlay=Image.new('RGBA',(1920,1080),(0,0,0,0));d=ImageDraw.Draw(overlay)
 d.rectangle((0,0,1920,112),fill='#0b2437');d.rectangle((0,992,1920,1080),fill='#0b2437')
 d.text((52,14),title,font=ImageFont.truetype(FONT,31),fill='#ffffff')
 d.text((52,62),subtitle,font=ImageFont.truetype(FONT,22),fill='#c6dbe7')
 d.text((52,1005),'ACTUAL ONYX TESTNET FOOTAGE / EDITED, RECOVERED RUN / DECEMBER 7, 2026',font=ImageFont.truetype(FONT,18),fill='#c6dbe7')
 d.text((52,1040),'mGNOT = 0.001 GNOT. Prefunded fixture. Gross payouts shown; native chain fees exceed these small amounts.',font=ImageFont.truetype(FONT,20),fill='#ffffff')
 caption=OUT/f'{i:02d}-caption.png';overlay.save(caption);dest=OUT/f'{i:02d}-{name}.mp4'
 cmd=['ffmpeg','-hide_banner','-loglevel','error','-y']
 cmd+=['-loop','1','-framerate','24','-i',str(source)] if still else ['-ss',str(start),'-i',str(source)]
 cmd+=['-loop','1','-i',str(caption),'-filter_complex','[0:v]fps=24,scale=1600:880:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:112+(880-ih)/2:color=0x0b2437,setsar=1[base];[base][1:v]overlay=0:0:shortest=1,format=yuv420p[v]','-map','[v]','-an','-t',str(duration),'-c:v','libx264','-threads','2','-preset','fast','-crf','21','-movflags','+faststart',str(dest)]
 subprocess.run(cmd,check=True)
 manifest.append({'scene':name,'source':str(source.relative_to(ROOT)),'sourceSha256':hashlib.sha256(source.read_bytes()).hexdigest(),'startSeconds':start,'durationSeconds':duration,'still':still,'title':title,'caption':subtitle,'segment':dest.name})
(OUT/'concat.txt').write_text(''.join("file '"+row['segment']+"'\n" for row in manifest))
final=BASE/'standby-captioned-demo.mp4'
subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','concat','-safe','0','-i',str(OUT/'concat.txt'),'-c','copy','-movflags','+faststart',str(final)],check=True)
meta=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration:stream=width,height,codec_name','-of','json',str(final)]))
(OUT/'edit-manifest.json').write_text(json.dumps({'description':'Captioned edit of actual public run, not an uninterrupted recording. Real wait cuts and receipt recovery are explicitly labelled. No narration or generated app events.','scenes':manifest,'output':str(final.relative_to(ROOT)),'sha256':hashlib.sha256(final.read_bytes()).hexdigest(),'metadata':meta},indent=2)+'\n')
print(json.dumps({'output':str(final),'metadata':meta,'bytes':final.stat().st_size}))
