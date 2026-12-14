"""Render a clearer captioned edit of the archived Onyx run; no network or signing.

Requires FFmpeg/FFprobe and Pillow. Keeps the original 62-second film untouched.
Cards are explicitly labelled summaries derived from the retained evidence.
"""
from pathlib import Path
import argparse
import hashlib
import json
import subprocess
import textwrap
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'docs/media/standby-film'
FILM = ROOT / 'docs/media/standby-judge-film.mp4'
BASE = ROOT / 'research/final-qa'
FONT_DIR = Path('/usr/share/fonts/truetype/dejavu')
W, H, FPS = 1920, 1080, 24
BG, INK, MUTED, ACCENT = '#f5f7f5', '#183536', '#435c5d', '#0d6d65'


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(args):
    subprocess.run(args, check=True)


def metadata(path):
    return json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries',
        'format=duration:stream=codec_name,width,height,pix_fmt', '-of', 'json', str(path)]))


def font(size, bold=False):
    return ImageFont.truetype(str(FONT_DIR / ('DejaVuSans-Bold.ttf' if bold else 'DejaVuSans.ttf')), size)


def lines(draw, value, xy, size=34, width=52, color=INK, bold=False, gap=12):
    x, y = xy
    for paragraph in value.split('\n'):
        wrapped = textwrap.wrap(paragraph, width=width) or ['']
        for line in wrapped:
            draw.text((x, y), line, font=font(size, bold), fill=color)
            y += size + gap
    return y


def canvas(title, description, card=False):
    image = Image.new('RGBA', (W, H), BG)
    draw = ImageDraw.Draw(image)
    draw.text((64, 30), 'STANDBY  /  CHANGE WHO WAITS', font=font(26, True), fill=ACCENT)
    draw.text((1100, 34), 'RECORDED ONYX RUN / 7 DEC 2026', font=font(23), fill=MUTED)
    lines(draw, title, (64, 90), size=46, width=67, bold=True)
    if description:
        lines(draw, description, (64, 250), size=33, width=38 if not card else 85)
    draw.line((64, 938, 1856, 938), fill='#c5d4cf', width=2)
    draw.text((64, 956), 'Edited archive, not live execution. Actual footage and captured states; summary cards are labelled.', font=font(23), fill=INK)
    draw.text((64, 993), 'All amounts: mGNOT. 1 mGNOT = 0.001 GNOT. Prefunded fixture; gross payouts, not net profit.', font=font(23), fill=INK)
    draw.text((64, 1030), 'Native chain costs exceed these small payouts. All demo accounts share one local adapter.', font=font(23), fill=INK)
    return image


def summary_card(title, items):
    image = canvas(title, '', True)
    draw = ImageDraw.Draw(image)
    draw.text((64, 220), 'RECORDED DEAL SUMMARY / DERIVED FROM RETAINED SNAPSHOTS', font=font(23, True), fill=ACCENT)
    y = 300
    for label, value, detail in items:
        draw.text((70, y), label, font=font(34, True), fill=ACCENT)
        draw.text((340, y), value, font=font(39, True), fill=INK)
        draw.text((340, y + 62), detail, font=font(27), fill=MUTED)
        y += 180
    return image


def check():
    m = json.loads((OUT / 'manifest.json').read_text())
    assert sha(FILM) == m['sha256'], 'film hash drift'
    assert sha(BASE / 'standby-captioned-demo.mp4') == m['originalFilmSha256'], 'original film changed'
    assert sha(BASE / 'flow-evidence-onyx.json') == m['evidenceSha256'], 'source evidence changed'
    assert len(m['scenes']) == 10
    total = sum(s['durationSeconds'] for s in m['scenes'])
    meta = metadata(FILM)
    assert abs(float(meta['format']['duration']) - total) < 0.05
    assert len(meta['streams']) == 1 and meta['streams'][0]['codec_name'] == 'h264'
    assert (meta['streams'][0]['width'], meta['streams'][0]['height']) == (W, H)
    for row in m['scenes']:
        assert sha(ROOT / row['source']) == row['sourceSha256']
        assert row['durationSeconds'] >= 7
    run(['ffmpeg', '-v', 'error', '-i', str(FILM), '-f', 'null', '-'])
    print(json.dumps({'verified': True, 'durationSeconds': total, 'scenes': len(m['scenes']),
        'file': str(FILM), 'sha256': m['sha256'], 'originalFilmUnchanged': True}))


def render():
    OUT.mkdir(parents=True, exist_ok=True)
    evidence_path = BASE / 'flow-evidence-onyx.json'
    e = json.loads(evidence_path.read_text())
    old = json.loads((BASE / 'video-edit/edit-manifest.json').read_text())
    assert sha(BASE / 'standby-captioned-demo.mp4') == old['sha256']
    assert e['environment'] == 'testnet'
    before, exchanged, paid, rewarded = (e[k] for k in ('beforeExchange', 'exchanged', 'paid', 'rewarded'))
    fixture = e['main']
    deposit = lambda state, key: next(d for d in state['realm']['deposits'] if d['id'] == fixture[key])
    for scene in old['scenes']:
        assert sha(ROOT / scene['source']) == scene['sourceSha256'], 'archived footage hash drift'
    def owned(state, key, party):
        return sum(int(p['amount']) for p in deposit(state, key)['positions'] if p['owner'] == state['accounts'][party])
    assert owned(before, 'laterId', 'mara') == 100000
    assert owned(exchanged, 'laterId', 'mara') == 35000
    assert owned(exchanged, 'firstId', 'mara') + owned(exchanged, 'secondId', 'mara') == 65000
    assert owned(rewarded, 'firstId', 'alice') == 0
    assert deposit(rewarded, 'firstId')['rewardPaid'] == '2000'
    assert deposit(paid, 'secondId')['reserve'] == '5000'
    earlier = deposit(before, 'firstId')['releaseAt']
    later = deposit(before, 'laterId')['releaseAt']
    assert earlier != later
    open_card = summary_card('Mara needs an earlier release. The source date stays fixed.', [
        ('Mara', '100 later; needs 65 earlier', 'Without exchange, the original 100 stays at its original release.'),
        ('Alice', '40 earlier', 'May accept a longer wait for separately funded compensation.'),
        ('Bob', '30 earlier', 'May move part of his principal and keep the remainder earlier.')])
    deal_card = summary_card('One exact agreement changes all three positions.', [
        ('Mara', '65 earlier + 35 later', 'Pays 0.90 to Alice, 0.60 to Bob and a 0.10 application fee.'),
        ('Alice', '40 later + 0.90 compensation', 'Original source reward stays hers; no earlier source release.'),
        ('Bob', '25 later + 5 earlier + 0.60', 'Source dates do not move. Chain costs are additional.')])
    open_card.save(OUT / 'need.png')
    deal_card.save(OUT / 'bargain.png')
    original = {s['scene']: s for s in old['scenes']}
    scenes = [
        ('need', OUT / 'need.png', 0, 8, True, '', ''),
        ('bargain', OUT / 'bargain.png', 0, 12, True, '', ''),
        ('consent', ROOT / original['consent']['source'], 38, 8, False, 'Three exact grants. Separately funded compensation.', 'Actual archived consent footage.\nThe source principal is not spent as compensation.'),
        ('exchange', ROOT / original['exchange']['source'], 46, 8, False, 'The rights moved. Principal is not paid yet.', '65 earlier; 35 later.\nAlice and Bob take later rights.\nNo early source redemption.'),
        ('fee', ROOT / original['fee-control']['source'], 24, 8, False, 'Change only the fee: refused. Original terms: accepted.', 'Same proof batch.\nSame attached payment.\nRefusal still costs a chain fee.'),
        ('collection', ROOT / original['collection']['source'], 28, 7, False, 'Actual source maturity, then collection.', 'Elapsed-time cut.\nNo chain-clock acceleration.\nWhole sources fund the tagged payouts and rewards.'),
        ('principal', ROOT / original['paid']['source'], 0, 9, True, 'Mara received 65 mGNOT gross principal.', 'Native receipt: block 1695975.\nBob retains a tagged 5 reserve.\nAt this recorded point, later 100 is uncollected.'),
        ('reward', ROOT / original['recovery']['source'], 0, 12, True, 'Alice: zero original principal. Her reward still paid.', 'A principal holder collected the source first.\nThen Alice withdrew the funded 2 reward through another client.\nBoth clients are team-authored.'),
        ('receipt', ROOT / original['receipt']['source'], 0, 10, True, 'The reward committed. The receipt was recovered.', 'Block 1695976, index 2.\n2,000 ugnot paid to Alice.\nRead-only reconciliation: no second payment.'),
        ('close', ROOT / original['recovery']['source'], 0, 8, True, 'Her principal moved. The original reward stayed hers.', 'Recorded prototype, not market demand.\nAll public source dates have now passed.\nInspect exact snapshots and native receipts.')]
    rows = []
    for index, (name, source, start, duration, still, title, description) in enumerate(scenes):
        dest = OUT / f'{index:02d}-{name}.mp4'
        args = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y']
        args += ['-loop', '1', '-framerate', str(FPS), '-i', str(source)] if still else ['-ss', str(start), '-i', str(source)]
        if title:
            overlay = canvas(title, description)
            # A transparent window retains real footage below the explanatory overlay.
            overlay.paste((0, 0, 0, 0), (810, 230, 1860, 920))
            overlay_path = OUT / f'{index:02d}-overlay.png'
            overlay.save(overlay_path)
            args += ['-loop', '1', '-i', str(overlay_path), '-filter_complex',
                f'[0:v]fps={FPS},scale=1050:690:force_original_aspect_ratio=decrease,pad=1920:1080:810:230:color=0xf5f7f5,tpad=stop_mode=clone:stop_duration={duration},setsar=1[base];[base][1:v]overlay=0:0:shortest=1,format=yuv420p[v]', '-map', '[v]']
        else:
            args += ['-vf', f'fps={FPS},format=yuv420p,setsar=1']
        args += ['-an', '-t', str(duration), '-c:v', 'libx264', '-threads', '2', '-preset', 'fast', '-crf', '21', '-movflags', '+faststart', str(dest)]
        run(args)
        rows.append({'scene': name, 'source': str(source.relative_to(ROOT)), 'sourceSha256': sha(source),
            'startSeconds': start, 'durationSeconds': duration, 'still': still, 'title': title,
            'caption': description, 'segment': dest.name, 'presentation': 'summary card' if not title else 'archived footage/state beside explanatory text',
            'heldFinalFrame': not still})
    (OUT / 'concat.txt').write_text(''.join(f"file '{s['segment']}'\n" for s in rows))
    run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', str(OUT / 'concat.txt'), '-c', 'copy', '-movflags', '+faststart', str(FILM)])
    manifest = {'description': 'Captioned explanatory re-edit of the real recovered December 7 Onyx run. Two labelled evidence-summary cards; archived footage and paid-state/receipt captures. Some final clip frames are held. No new execution, narration, timing measurement or chain write.',
        'evidenceSha256': sha(evidence_path), 'originalFilmSha256': old['sha256'], 'scenes': rows,
        'output': str(FILM.relative_to(ROOT)), 'sha256': sha(FILM), 'metadata': metadata(FILM)}
    (OUT / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    check()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check-only', action='store_true')
    options = parser.parse_args()
    check() if options.check_only else render()
