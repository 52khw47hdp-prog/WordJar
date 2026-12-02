# 工具 · 把新版「单词.apkg」导入网站：decks/words.js + audio/
# 用法：python 工具_导入单词.py <apkg 路径>
# 牌组字段：0 单词 1 音标 2 词性 3 使用场景 4 中文 5 例句(含高亮) 6 场景讲解 7 对话 8 语法 9 音频
import json, os, re, shutil, sqlite3, sys, tempfile, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'decks')
AUDIO = os.path.join(HERE, 'audio')


def strip_tags(s):
    s = re.sub(r'<br\s*/?>', ' ', s or '')
    s = re.sub(r'<[^>]+>', '', s)
    return re.sub(r'\s+', ' ', s).strip()


def open_col(apkg):
    z = zipfile.ZipFile(apkg)
    name = 'collection.anki21' if any(i.filename == 'collection.anki21' for i in z.infolist()) else 'collection.anki2'
    tmp = tempfile.mkdtemp()
    z.extract(name, tmp)
    return z, sqlite3.connect(os.path.join(tmp, name))


def blank_of(ex_html):
    return re.sub(r'<span\s+class="tw">.*?</span>', '<span class="blank"></span>', ex_html or '', flags=re.I)


def main():
    if len(sys.argv) < 2:
        print('用法：python 工具_导入单词.py <apkg 路径>')
        return
    apkg = sys.argv[1].strip('"')
    z, con = open_col(apkg)
    cards = []
    for nid, flds in con.execute('select id, flds from notes order by id'):
        f = (flds.split('\x1f') + [''] * 12)[:12]
        w = strip_tags(f[0])
        if not w:
            continue
        m = re.search(r'\[sound:(\S+?)\]', f[9])
        audio = m.group(1) if m else ''
        audio = re.sub(r'\.mp3$', '', audio)
        ex = (f[5] or '').strip()
        cards.append({
            'id': nid, 'w': w, 'ipa': strip_tags(f[1]), 'pos': strip_tags(f[2]),
            'tip': strip_tags(f[3]), 'zh': strip_tags(f[4]),
            'ex': strip_tags(ex), 'exh': ex, 'blank': blank_of(ex),
            'scene': (f[6] or '').strip(), 'dia': (f[7] or '').strip(), 'gram': (f[8] or '').strip(),
            'snd': audio,
        })
    con.close()

    # 抽音频：apkg 里 media 是 {zip序号: 文件名}
    media = json.loads(z.read('media').decode('utf-8')) if 'media' in z.namelist() else {}
    os.makedirs(AUDIO, exist_ok=True)
    byname = {v: k for k, v in media.items()}     # 文件名 -> zip 序号
    n = 0
    for c in cards:
        if not c['snd']:
            continue
        fn = c['snd'] + '.mp3'
        idx = byname.get(fn)
        if idx is None:
            c['snd'] = ''
            continue
        out = os.path.join(AUDIO, fn)
        if not os.path.exists(out) or os.path.getsize(out) == 0:
            with z.open(idx) as fh, open(out, 'wb') as wh:
                shutil.copyfileobj(fh, wh)
        n += 1
    z.close()

    data = {'key': 'words', 'name': '情景单词',
            'sub': '单词 %d 张 · 例句挖空 + 美音' % len(cards), 'cards': cards}
    os.makedirs(OUT, exist_ok=True)
    dst = os.path.join(OUT, 'words.js')
    with open(dst, 'w', encoding='utf-8') as fh:
        fh.write('window.WD_DECK=' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';')
    print('单词卡 %d 张、音频 %d 条 -> %s' % (len(cards), n, dst))


if __name__ == '__main__':
    main()
