"""Render a product-first edit of the archived Onyx run; no network or signing.

Requires FFmpeg/FFprobe and Pillow. Keeps the original 62-second film untouched.
The silent film has a separate timed WebVTT caption track. Cards are labelled
summaries derived from the retained evidence.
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
VTT = ROOT / 'docs/media/standby-judge-film.vtt'
WALLET_CAPTURE = OUT / 'wallet-demo-capture.json'
WALLET_SCREEN = OUT / 'wallet-demo.png'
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


def canvas(title, description, card=False, context='ONYX TESTNET ARCHIVE / 7 DEC 2026', footer='READ-ONLY PLAYBACK  ·  TEAM-CONTROLLED FIXTURE  ·  NO LIVE EXECUTION'):
    image = Image.new('RGBA', (W, H), BG)
    draw = ImageDraw.Draw(image)
    draw.text((64, 30), 'STANDBY  /  GNO DEPOSIT RIGHTS', font=font(26, True), fill=ACCENT)
    draw.text((1100, 34), context, font=font(23), fill=MUTED)
    lines(draw, title, (64, 90), size=46, width=67, bold=True)
    if description:
        lines(draw, description, (64, 250), size=33, width=38 if not card else 85)
    draw.line((64, 938, 1856, 938), fill='#c5d4cf', width=2)
    draw.text((64, 956), footer, font=font(23, True), fill=INK)
    draw.text((64, 993), 'Amounts are mGNOT (1 mGNOT = 0.001 GNOT). Reward funding is prefunded.', font=font(23), fill=INK)
    draw.text((64, 1030), 'Gross payouts are shown; native chain costs exceed these small fixture amounts.', font=font(23), fill=INK)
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


def vtt_time(seconds):
    millis = round(seconds * 1000)
    hours, millis = divmod(millis, 3_600_000)
    minutes, millis = divmod(millis, 60_000)
    secs, millis = divmod(millis, 1000)
    return f'{hours:02d}:{minutes:02d}:{secs:02d}.{millis:03d}'


def caption_track(rows):
    chunks = ['WEBVTT', '']
    offset = 0
    for index, row in enumerate(rows, 1):
        end = offset + row['durationSeconds']
        chunks.extend([str(index), f'{vtt_time(offset)} --> {vtt_time(end)}', row['captionText'], ''])
        offset = end
    return '\n'.join(chunks)


def check():
    m = json.loads((OUT / 'manifest.json').read_text())
    assert sha(FILM) == m['sha256'], 'film hash drift'
    assert sha(VTT) == m['captionsSha256'], 'caption track hash drift'
    assert sha(BASE / 'standby-captioned-demo.mp4') == m['originalFilmSha256'], 'original film changed'
    assert sha(BASE / 'flow-evidence-onyx.json') == m['evidenceSha256'], 'source evidence changed'
    assert len(m['scenes']) == 11
    vtt = VTT.read_text()
    assert vtt.startswith('WEBVTT\n\n') and vtt.count('-->') == len(m['scenes']), 'caption cue count or format drift'
    total = sum(s['durationSeconds'] for s in m['scenes'])
    assert total == 90, 'submission film duration changed'
    capture = json.loads(WALLET_CAPTURE.read_text())
    assert capture['route'] == '/app' and capture['chainId'] == 'onyx-1'
    assert capture['walletConnected'] is False and capture['chainWrites'] == 0
    assert capture['rpcResponses'] and all(row['status'] == 200 for row in capture['rpcResponses'])
    assert sha(WALLET_CAPTURE) == m['walletCaptureSha256'], 'wallet capture metadata hash drift'
    assert capture == m['walletCapture'], 'wallet capture metadata drift'
    meta = metadata(FILM)
    assert abs(float(meta['format']['duration']) - total) < 0.05
    assert len(meta['streams']) == 1 and meta['streams'][0]['codec_name'] == 'h264'
    assert (meta['streams'][0]['width'], meta['streams'][0]['height']) == (W, H)
    for row in m['scenes']:
        assert sha(ROOT / row['source']) == row['sourceSha256']
        assert row['durationSeconds'] >= 7
    run(['ffmpeg', '-v', 'error', '-i', str(FILM), '-f', 'null', '-'])
    print(json.dumps({'verified': True, 'durationSeconds': total, 'scenes': len(m['scenes']),
        'file': str(FILM), 'sha256': m['sha256'], 'captions': str(VTT),
        'captionsSha256': m['captionsSha256'], 'originalFilmUnchanged': True}))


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
    wallet_capture = json.loads(WALLET_CAPTURE.read_text())
    assert sha(WALLET_SCREEN) == wallet_capture['screenshotSha256']
    open_card = summary_card('Move collection rights between locked Gno deposits.', [
        ('RIGHTS', 'Holders agree on a transfer', 'Collection rights change after source maturity.'),
        ('DATES', 'Each source keeps its date', 'The exchange does not redeem a source early.'),
        ('REWARDS', 'Original beneficiary stays attached', 'Rewards remain tied to their source depositor.')])
    deal_card = summary_card('A three-party settlement changes the holders.', [
        ('Mara', '65 earlier + 35 later', 'Pays 0.90 to Alice, 0.60 to Bob and a 0.10 application fee.'),
        ('Alice', '40 later + 0.90 compensation', 'Original source reward stays hers; no earlier source release.'),
        ('Bob', '25 later + 5 earlier + 0.60', 'Source dates do not move. Chain costs are additional.')])
    open_card.save(OUT / 'need.png')
    deal_card.save(OUT / 'bargain.png')
    original = {s['scene']: s for s in old['scenes']}
    scenes = [
        ('need', OUT / 'need.png', 0, 8, True, '', ''),
        ('bargain', OUT / 'bargain.png', 0, 8, True, '', ''),
        ('wallet-demo', WALLET_SCREEN, 0, 9, True, 'Try the testnet with your wallet.', f'Current /app view checked against Onyx at block {wallet_capture["height"]}.\nNo wallet was connected or transaction sent for this capture.\nThe receipts that follow are from the December 7 archive.'),
        ('consent', ROOT / original['consent']['source'], 38, 7, False, 'Three exact approvals. Separately funded compensation.', 'Actual archived consent footage.\nSource principal is not used as compensation.'),
        ('exchange', ROOT / original['exchange']['source'], 46, 8, False, 'Collection rights change. Principal is not paid yet.', '65 earlier; 35 later.\nAlice and Bob take later rights.\nNo early source redemption.'),
        ('fee', ROOT / original['fee-control']['source'], 24, 8, False, 'A changed fee is refused. The accepted terms succeed.', 'Same proof batch.\nSame attached payment.\nThe refusal still costs a chain fee.'),
        ('collection', ROOT / original['collection']['source'], 28, 7, False, 'Source maturity comes before collection.', 'Elapsed-time cut.\nNo chain-clock acceleration.\nWhole sources fund tagged payouts and rewards.'),
        ('principal', ROOT / original['paid']['source'], 0, 9, True, 'Mara received 65 mGNOT gross principal.', 'Native receipt: block 1695975.\nBob retains a tagged 5 reserve.\nAt this recorded point, later 100 is uncollected.'),
        ('reward', ROOT / original['recovery']['source'], 0, 9, True, 'Alice: zero original principal. Her reward still paid.', 'A principal holder collected the source first.\nThen Alice withdrew the funded 2 reward through another client.\nBoth clients are team-authored.'),
        ('receipt', ROOT / original['receipt']['source'], 0, 10, True, 'The reward committed. The receipt was recovered.', 'Block 1695976, index 2.\n2,000 ugnot paid to Alice.\nRead-only reconciliation: no second payment.'),
        ('close', ROOT / original['recovery']['source'], 0, 7, True, 'STANDBY is a recorded Gno prototype.', 'Source custody and exchange logic run in separate realms.\nThis recording establishes no outside demand or independent adoption.\nInspect the snapshots and native receipts.')]
    caption_text = {
        'need': 'STANDBY moves collection rights between locked Gno deposits. Each source keeps its release date, and the original reward beneficiary stays attached.',
        'bargain': 'A recorded team-controlled example shows three holders approving one settlement. Amounts are in mGNOT; native chain fees are additional.',
        'wallet-demo': f'The current /app screen was captured at {wallet_capture["capturedAt"]} with read-only Onyx state at block {wallet_capture["height"]}. No wallet was connected and no transaction was sent for this capture. Later receipts are from the archived December 7 run.',
        'consent': 'Three exact approvals authorize separately funded compensation. The source principal is not used as compensation.',
        'exchange': 'The agreement changes collection rights before principal is paid. The source dates remain fixed, and no source is redeemed early.',
        'fee': 'A changed application fee is refused while the accepted terms succeed. Both calls use the same proof batch and attached payment.',
        'collection': 'Collection follows actual source maturity. The edit marks the elapsed wait and does not accelerate the chain clock.',
        'principal': 'Mara receives 65 mGNOT gross principal. Bob retains a tagged 5 mGNOT reserve; the later 100 mGNOT source is uncollected at this recorded point.',
        'reward': 'Alice has no original principal. After a principal holder collects the source, Alice withdraws her original funded reward through another team-authored client.',
        'receipt': 'The reward committed in block 1695976, transaction index 2. Read-only reconciliation recovered the receipt without repeating payment.',
        'close': 'STANDBY is a recorded Gno prototype with separate source-custody and exchange realms. This recording does not establish outside demand or independent adoption.'}
    rows = []
    for index, (name, source, start, duration, still, title, description) in enumerate(scenes):
        dest = OUT / f'{index:02d}-{name}.mp4'
        args = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y']
        args += ['-loop', '1', '-framerate', str(FPS), '-i', str(source)] if still else ['-ss', str(start), '-i', str(source)]
        if title:
            if name == 'wallet-demo':
                overlay = canvas(title, description, context='CURRENT APP / CAPTURED 17 DEC 2026',
                    footer='READ-ONLY ONYX SNAPSHOT  ·  NO WALLET CONNECTED  ·  NO TRANSACTION SENT')
            else:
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
        row = {'scene': name, 'source': str(source.relative_to(ROOT)), 'sourceSha256': sha(source),
            'startSeconds': start, 'durationSeconds': duration, 'still': still, 'title': title,
            'caption': description, 'captionText': caption_text[name], 'segment': dest.name, 'presentation': 'summary card' if not title else 'archived footage/state beside explanatory text',
            'heldFinalFrame': not still}
        if name == 'wallet-demo':
            row['presentation'] = 'current wallet interface beside explanatory text; read-only Onyx snapshot'
        rows.append(row)
    (OUT / 'concat.txt').write_text(''.join(f"file '{s['segment']}'\n" for s in rows))
    run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', str(OUT / 'concat.txt'), '-c', 'copy', '-movflags', '+faststart', str(FILM)])
    VTT.write_text(caption_track(rows))
    manifest = {'description': 'Product-first silent edit showing the current wallet interface with a read-only Onyx snapshot, followed by archived December 7 Onyx consent, settlement, payments and receipts. The new screen capture contains no wallet signing or chain write. Some archived clip frames are held.',
        'evidenceSha256': sha(evidence_path), 'originalFilmSha256': old['sha256'],
        'walletCaptureSha256': sha(WALLET_CAPTURE), 'walletCapture': wallet_capture, 'scenes': rows,
        'output': str(FILM.relative_to(ROOT)), 'sha256': sha(FILM),
        'captionsOutput': str(VTT.relative_to(ROOT)), 'captionsSha256': sha(VTT),
        'audio': 'none; silent explanatory edit', 'captionFormat': 'WebVTT sidecar, one timed cue per scene',
        'metadata': metadata(FILM)}
    (OUT / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    check()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check-only', action='store_true')
    options = parser.parse_args()
    check() if options.check_only else render()
