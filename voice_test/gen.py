import json,subprocess,os,wave
from piper import PiperVoice
q=json.load(open('evalset/questions.json'))['questions']
qs=[x for x in q if not x.get('follow_of')][:40]
os.makedirs('voice_test/wav',exist_ok=True)
v=PiperVoice.load('voice_test/en_US-lessac-medium.onnx')
rows=[]
for x in qs:
    raw=f"voice_test/raw.wav"
    with wave.open(raw,'wb') as w: v.synthesize_wav(x['q'],w)
    subprocess.run(['ffmpeg','-loglevel','error','-y','-i',raw,'-ar','16000','-ac','1',f"voice_test/wav/{x['id']}.wav"])
    rows.append({'id':x['id'],'q':x['q']})
json.dump(rows,open('voice_test/wav/truth.json','w'))
print(len(rows))
